import AppKit
import CoreImage
import CoreServices
import Foundation
@preconcurrency import ScreenCaptureKit

private struct VoiceOverObservation: Encodable {
    let phrase: String
    let voiceOverCursor: String
    let keyboardCursor: String
}

private struct ObserverReply: Encodable {
    let code: Int32
    let output: String
}

private enum GuestPermission: String {
    case automation
    case accessibility
    case voiceOverAppleScript = "voiceover-applescript"
    case screenRecording = "screen-recording"
}

@main
@MainActor
private enum ObserveVoiceOver {
    private static let lastPhrase: OSType = 0x6C61_7072
    private static let phraseContent: OSType = 0x6C70_7478
    private static let keyboardCursor: OSType = 0x6B62_6375
    private static let textUnderCursor: OSType = 0x766F_7478
    private static let missingValue: OSType = 0x6D73_6E67
    private static let invalidArguments = ObservationError(message: "Invalid observer arguments.")

    private static func target(
        _ value: String, _ reference: String, isolated: Bool, application: String? = nil
    ) throws -> ForegroundWindow {
        guard let pid = pid_t(value), pid > 0, String(pid) == value, !reference.isEmpty
        else { throw invalidArguments }
        if isolated {
            guard application == nil, let id = CGWindowID(reference), id != kCGNullWindowID,
                String(id) == reference
            else { throw invalidArguments }
            return ForegroundWindow(
                bundleId: "com.apple.Safari", processId: pid, windowTitle: "", windowId: id)
        }
        return ForegroundWindow(
            bundleId: try bundleID(application), processId: pid, windowTitle: reference,
            windowId: nil)
    }

    private static func bundleID(_ value: String?) throws -> String {
        guard let value else { return "com.apple.Safari" }
        guard value.utf8.count <= 255,
            value.wholeMatch(of: /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/) != nil
        else { throw invalidArguments }
        return value
    }

    private static func rotorWindow(_ value: String, opening: Bool = false) throws -> CGWindowID {
        guard let id = CGWindowID(value), String(id) == value, (id == 0) == opening else {
            throw invalidArguments
        }
        return id
    }

    static func main() async {
        var arguments = Array(CommandLine.arguments.dropFirst())
        let reply = arguments.first == "--reply"
        if reply { arguments.removeFirst() }
        let isolated = arguments.first == "--isolated"
        if isolated { arguments.removeFirst() }
        var output = Data()
        var code: Int32 = 0
        do {
            if isolated {
                guard let operation = arguments.first,
                    ["sample", "move", "activate", "rotor", "preview"].contains(operation)
                else { throw invalidArguments }
            }
            switch arguments.first {
            case "verify":
                guard arguments.count == 1 else { throw invalidArguments }
                _ = try observe(voiceOverEvents())
            case "wait-ready":
                guard arguments.count == 1 || arguments == ["wait-ready", "--preview"] else {
                    throw invalidArguments
                }
                let app = try await VoiceOverReadiness.waitForLaunch {
                    try verifyRequest(reply)
                }
                let next = try await VoiceOverReadiness.waitForCursor {
                    try verifyRequest(reply)
                    try VoiceOverReadiness.requireSameApplication(app)
                } probe: {
                    try await nextPermission(
                        for: app.processIdentifier, request: nil, preview: arguments.count == 2)
                }
                output = Data((next?.rawValue ?? "verified").utf8)
            case "permissions", "permissions-preview":
                let preview = arguments.first == "permissions-preview"
                let request = arguments.dropFirst().first.flatMap(GuestPermission.init(rawValue:))
                guard arguments.count == (request == nil ? 1 : 2),
                    preview || request != .screenRecording
                else { throw ObservationError(message: "Invalid guest permission request.") }
                let next = try await nextPermission(
                    for: voiceOverPID(), request: request, preview: preview)
                output = Data((next?.rawValue ?? "verified").utf8)
            case "preflight", "authorize":
                guard arguments.count == 1 else { throw invalidArguments }
                let prompt = arguments.first == "authorize"
                let pid = try voiceOverPID()
                let permission = await automationPermission(for: pid, prompt: prompt)
                try requirePermission(permission)
                try VoiceOverDesktop.requireAccessibility(prompt: prompt)
            case "preflight-preview", "authorize-preview":
                guard arguments.count == 1 else { throw invalidArguments }
                let prompt = arguments.first == "authorize-preview"
                guard try await hasScreenRecording(prompt: prompt) else {
                    throw ObservationError(
                        message: "Grant the observer Screen Recording in this guest and retry.")
                }
            case "preview":
                guard (3...4).contains(arguments.count) else { throw invalidArguments }
                let window = try target(arguments[1], arguments[2], isolated: isolated)
                let menu = arguments.count == 4 ? try rotorWindow(arguments[3]) : nil
                output = try await preview(window, menu, reply: reply)
            case "window", "window-isolated":
                let isolatedWindow = arguments.first == "window-isolated"
                guard arguments.count <= (isolatedWindow ? 1 : 2) else { throw invalidArguments }
                let bundleId = try bundleID(arguments.dropFirst().first)
                let (window, _) = try VoiceOverDesktop.foregroundWindow(
                    bundleId: bundleId, isolated: isolatedWindow)
                output = try JSONEncoder().encode(window)
            case "sample":
                guard (3...4).contains(arguments.count) else { throw invalidArguments }
                let window = try target(
                    arguments[1], arguments[2], isolated: isolated,
                    application: arguments.dropFirst(3).first)
                let events = try voiceOverEvents()
                try VoiceOverDesktop.verifyWindow(window)
                let sample = try observe(events)
                try VoiceOverDesktop.verifyWindow(window)
                output = try JSONEncoder().encode(sample)
            case "move":
                guard (4...5).contains(arguments.count),
                    let command = VoiceOverCursorCommand(rawValue: arguments[1]),
                    command != .activate
                else { throw invalidArguments }
                let window = try target(
                    arguments[2], arguments[3], isolated: isolated,
                    application: arguments.dropFirst(4).first)
                try send(command, window: window, reply: reply)
            case "activate":
                guard arguments.count == 3 else { throw invalidArguments }
                let window = try target(arguments[1], arguments[2], isolated: isolated)
                try send(.activate, window: window, reply: reply)
            case "rotor":
                guard arguments.count == 5,
                    let command = VoiceOverRotor(rawValue: arguments[1])
                else { throw invalidArguments }
                let window = try target(arguments[2], arguments[3], isolated: isolated)
                let menuId = try rotorWindow(arguments[4], opening: command == .open)
                let events = try voiceOverEvents()
                let focused = try VoiceOverDesktop.verifyWindow(window)
                if command != .cancel {
                    try VoiceOverDesktop.requireWebItem(events, in: window, focused: focused)
                }
                let menu = try await command.send(window: menuId) {
                    try VoiceOverDesktop.verifyWindow(window)
                    try verifyRequest(reply)
                }
                output = try JSONEncoder().encode(menu)
            default:
                throw ObservationError(message: "Unknown observer command.")
            }
        } catch is MissingRotorError {
            code = 4
        } catch {
            code = error is ForegroundWindowError ? 2 : (error is WebItemError ? 3 : EXIT_FAILURE)
            output = Data("\(error.localizedDescription)\n".utf8)
        }
        if reply {
            let result = ObserverReply(code: code, output: String(decoding: output, as: UTF8.self))
            guard var data = try? JSONEncoder().encode(result) else { exit(EXIT_FAILURE) }
            data.append(0x0A)
            FileHandle.standardOutput.write(data)
        } else {
            let destination = code == 0 ? FileHandle.standardOutput : FileHandle.standardError
            destination.write(output)
        }
        exit(code)
    }

    private static func preview(_ window: ForegroundWindow, _ menu: CGWindowID?, reply: Bool)
        async throws -> Data
    {
        try verifyRequest(reply)
        try VoiceOverDesktop.verifyWindow(window)
        guard CGPreflightScreenCaptureAccess() else { return Data() }
        let content = try await SCShareableContent.excludingDesktopWindows(
            true, onScreenWindowsOnly: true)
        let matches = content.windows.filter {
            $0.owningApplication?.processID == window.processId && $0.windowLayer == 0
                && window.matches(title: $0.title, id: $0.windowID)
        }
        guard matches.count == 1, let browser = matches.first,
            let display = content.displays.first(where: { $0.frame.intersects(browser.frame) })
        else { throw ForegroundWindowError() }

        let region = display.frame.intersection(browser.frame)
        let voiceOver = try voiceOverPID()
        let rotor = try menu.flatMap { try VoiceOverRotor.windows().contains($0) ? $0 : nil }
        let overlays = content.windows.filter {
            ($0.owningApplication?.processID == voiceOver || $0.windowID == rotor)
                && $0.frame.intersects(region)
        }
        let filter = SCContentFilter(display: display, including: [browser] + overlays)
        let configuration = SCStreamConfiguration()
        configuration.sourceRect = region.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
        let scale = min(1, 960 / region.width, 720 / region.height)
        configuration.width = max(2, Int(region.width * scale))
        configuration.height = max(2, Int(region.height * scale))
        configuration.showsCursor = false
        configuration.capturesAudio = false
        configuration.ignoreShadowsDisplay = true
        configuration.includeChildWindows = false
        try VoiceOverDesktop.verifyWindow(window)
        try verifyRequest(reply)
        let image = try await SCScreenshotManager.captureImage(
            contentFilter: filter, configuration: configuration)
        try verifyRequest(reply)
        try VoiceOverDesktop.verifyWindow(window)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let jpeg = CIContext().jpegRepresentation(
                of: CIImage(cgImage: image), colorSpace: space,
                options: [
                    kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.7
                ])
        else { throw ObservationError(message: "Could not encode the Safari preview.") }
        return jpeg.base64EncodedData()
    }

    private static func send(
        _ command: VoiceOverCursorCommand, window: ForegroundWindow, reply: Bool
    ) throws {
        let events = try voiceOverEvents()
        let focused = try VoiceOverDesktop.verifyWindow(window)
        if command == .activate {
            try VoiceOverDesktop.requireWebItem(events, in: window, focused: focused)
            try VoiceOverDesktop.verifyWindow(window)
        }
        try verifyRequest(reply)
        try command.send()
    }

    private static func verifyRequest(_ reply: Bool) throws {
        if reply {
            var info = stat()
            guard fstat(STDOUT_FILENO, &info) == 0, info.st_nlink > 0 else {
                throw ObservationError(message: "The observer request was cancelled.")
            }
        }
    }

    private static func voiceOverPID() throws -> pid_t {
        let applications = NSRunningApplication.runningApplications(
            withBundleIdentifier: "com.apple.VoiceOver")
        guard let application = applications.first else {
            throw ObservationError(
                message: "VoiceOver is off. Turn it on before sampling phrases or cursors.")
        }
        guard applications.count == 1 else {
            throw ObservationError(
                message: "The running VoiceOver instance could not be identified.")
        }

        return application.processIdentifier
    }

    private static func automationPermission(for pid: pid_t, prompt: Bool) async -> OSStatus {
        await Task.detached {
            VoiceOverAppleEvents(processIdentifier: pid).permission(askUserIfNeeded: prompt)
        }.value
    }

    private static func hasScreenRecording(prompt: Bool) async throws -> Bool {
        if CGPreflightScreenCaptureAccess() { return true }
        guard prompt else { return false }
        if CGRequestScreenCaptureAccess() { return true }
        try await Task.sleep(for: .seconds(3))
        return CGPreflightScreenCaptureAccess()
    }

    private static func nextPermission(
        for pid: pid_t, request: GuestPermission?, preview: Bool
    ) async throws -> GuestPermission? {
        let status = await automationPermission(for: pid, prompt: request == .automation)
        if status == errAEEventWouldRequireUserConsent || status == errAEEventNotPermitted {
            return .automation
        }
        if status == errAETimeout {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
        try requirePermission(status)
        guard VoiceOverDesktop.hasAccessibility(prompt: request == .accessibility) else {
            return .accessibility
        }
        do {
            _ = try readText(
                textUnderCursor, of: VoiceOverAppleEvents.voiceOverCursor,
                using: VoiceOverAppleEvents(processIdentifier: pid), requireValue: true)
        } catch let error as NSError where error.domain == NSOSStatusErrorDomain {
            switch error.code {
            case Int(errAEEventNotPermitted), Int(errAEEventWouldRequireUserConsent):
                return .automation
            case Int(errAEEventNotHandled), Int(errAEPrivilegeError):
                return .voiceOverAppleScript
            case Int(errAEEventFailed) where !preview:
                return .voiceOverAppleScript
            default:
                throw error
            }
        }
        if preview {
            guard try await hasScreenRecording(prompt: request == .screenRecording) else {
                return .screenRecording
            }
        }
        return nil
    }

    private static func requirePermission(_ permission: OSStatus) throws {
        guard permission == noErr else {
            throw ObservationError(
                message: "VoiceOver Apple Events permission check failed (OSStatus \(permission)).")
        }
    }

    private static func voiceOverEvents() throws -> VoiceOverAppleEvents {
        let events = VoiceOverAppleEvents(processIdentifier: try voiceOverPID())
        try requirePermission(events.permission())
        return events
    }

    private static func observe(_ events: VoiceOverAppleEvents) throws -> VoiceOverObservation {
        return VoiceOverObservation(
            phrase: try readText(phraseContent, of: lastPhrase, using: events),
            voiceOverCursor: try readText(
                textUnderCursor, of: VoiceOverAppleEvents.voiceOverCursor, using: events),
            keyboardCursor: try readText(textUnderCursor, of: keyboardCursor, using: events))
    }

    private static func readText(
        _ property: OSType, of container: OSType, using events: VoiceOverAppleEvents,
        requireValue: Bool = false
    ) throws -> String {
        guard let object = VoiceOverAppleEvents.property(container),
            let property = VoiceOverAppleEvents.property(property, of: object)
        else {
            throw ObservationError(message: "Could not create the VoiceOver Apple Event property.")
        }

        let value = try events.read(property, timeout: 2)
        if value.descriptorType == DescType(typeNull) || value.descriptorType == missingValue
            || (value.descriptorType == DescType(typeType) && value.typeCodeValue == missingValue)
        {
            if requireValue {
                throw VoiceOverReadinessError.missingCursor
            }
            return ""
        }
        guard let text = value.stringValue else {
            throw ObservationError(message: "VoiceOver returned an invalid text value.")
        }

        return text
    }
}
