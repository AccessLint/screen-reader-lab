import AppKit
@preconcurrency import ApplicationServices
import Foundation

struct ForegroundWindow: Encodable {
    let bundleId: String
    let processId: pid_t
    let windowTitle: String
    let windowId: CGWindowID?

    func matches(title: String?, id: CGWindowID?) -> Bool {
        if let windowId { return windowId == id }
        return windowTitle == title
    }
}

struct ForegroundWindowError: LocalizedError {
    var errorDescription: String? { "The foreground application window could not be verified." }
}

struct ObservationError: LocalizedError {
    let message: String

    var errorDescription: String? { message }
}

struct WebItemError: LocalizedError {
    var errorDescription: String? { "Move the VoiceOver cursor to an item in the test web area." }
}

enum VoiceOverCursorCommand: String {
    case activate
    case forward, backward, out
    case inward = "in"

    private var scriptCommand: String {
        switch self {
        case .activate: "perform action"
        case .forward: "move right"
        case .backward: "move left"
        case .inward: "move into item"
        case .out: "move out of item"
        }
    }

    @MainActor
    func send() throws {
        let source = """
            with timeout of 2 seconds
                tell application id "com.apple.VoiceOver" to tell vo cursor to \(scriptCommand)
            end timeout
            """
        var failure: NSDictionary?
        let script = NSAppleScript(source: source)
        guard script?.executeAndReturnError(&failure) != nil else {
            throw ObservationError(
                message: failure?[NSAppleScript.errorMessage] as? String
                    ?? "Could not perform the VoiceOver cursor command.")
        }
    }
}

@MainActor
enum VoiceOverDesktop {
    static func hasAccessibility(prompt: Bool) -> Bool {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt]
        return AXIsProcessTrustedWithOptions(options as CFDictionary)
    }

    static func requireAccessibility(prompt: Bool = false) throws {
        guard hasAccessibility(prompt: prompt) else {
            throw ObservationError(
                message: "Grant Accessibility access to Screen Reader Lab observer.")
        }
    }

    private static func attribute(_ element: AXUIElement, _ name: CFString) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, name, &value) == .success else { return nil }
        return value
    }

    private static func windowBounds(_ window: AXUIElement) throws -> CGRect {
        var origin = CGPoint.zero
        var size = CGSize.zero
        guard let position = attribute(window, kAXPositionAttribute as CFString),
            CFGetTypeID(position) == AXValueGetTypeID(),
            AXValueGetValue(unsafeDowncast(position, to: AXValue.self), .cgPoint, &origin),
            let dimensions = attribute(window, kAXSizeAttribute as CFString),
            CFGetTypeID(dimensions) == AXValueGetTypeID(),
            AXValueGetValue(unsafeDowncast(dimensions, to: AXValue.self), .cgSize, &size),
            size.width > 0, size.height > 0
        else { throw ForegroundWindowError() }
        return CGRect(origin: origin, size: size)
    }

    private static func isolatedWindowId(_ processId: pid_t, _ focused: AXUIElement) throws
        -> CGWindowID
    {
        guard attribute(focused, kAXRoleAttribute as CFString) as? String == kAXWindowRole,
            attribute(focused, kAXSubroleAttribute as CFString) as? String
                == kAXStandardWindowSubrole,
            attribute(focused, kAXModalAttribute as CFString) as? Bool == false,
            let children = attribute(focused, kAXChildrenAttribute as CFString) as? [AXUIElement],
            !children.contains(where: {
                attribute($0, kAXRoleAttribute as CFString) as? String == kAXSheetRole
            }),
            let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID)
                as? [[String: Any]]
        else { throw ForegroundWindowError() }
        return try matchingWindowId(processId, frame: windowBounds(focused), windows: windows)
    }

    static func matchingWindowId(_ processId: pid_t, frame: CGRect, windows: [[String: Any]]) throws
        -> CGWindowID
    {
        let visible = windows.filter {
            $0[kCGWindowOwnerPID as String] as? pid_t == processId
                && $0[kCGWindowLayer as String] as? Int == 0
        }
        guard visible.count == 1, let window = visible.first,
            let id = window[kCGWindowNumber as String] as? CGWindowID, id != kCGNullWindowID,
            let bounds = window[kCGWindowBounds as String] as? [String: Any],
            let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
            abs(frame.minX - rect.minX) <= 1, abs(frame.minY - rect.minY) <= 1,
            abs(frame.width - rect.width) <= 1, abs(frame.height - rect.height) <= 1
        else { throw ForegroundWindowError() }
        return id
    }

    static func foregroundWindow(bundleId: String, isolated: Bool) throws
        -> (ForegroundWindow, AXUIElement)
    {
        try requireAccessibility()
        guard let app = NSWorkspace.shared.frontmostApplication,
            app.bundleIdentifier == bundleId
        else { throw ForegroundWindowError() }

        let process = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(process, 0.5)
        guard let value = attribute(process, kAXFocusedWindowAttribute as CFString),
            CFGetTypeID(value) == AXUIElementGetTypeID(),
            let windows = attribute(process, kAXWindowsAttribute as CFString) as? [AXUIElement]
        else { throw ForegroundWindowError() }

        let focused = unsafeDowncast(value, to: AXUIElement.self)
        let title = windowTitle(focused) ?? ""
        let id: CGWindowID?
        if isolated {
            guard bundleId == "com.apple.Safari", windows.contains(where: { CFEqual($0, focused) })
            else { throw ForegroundWindowError() }
            id = try isolatedWindowId(app.processIdentifier, focused)
            guard let current = attribute(process, kAXFocusedWindowAttribute as CFString),
                CFEqual(current, focused)
            else { throw ForegroundWindowError() }
        } else {
            guard !title.isEmpty, windows.filter({ windowTitle($0) == title }).count == 1
            else { throw ForegroundWindowError() }
            id = nil
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier
        else { throw ForegroundWindowError() }

        let window = ForegroundWindow(
            bundleId: bundleId, processId: app.processIdentifier, windowTitle: title, windowId: id)
        return (window, focused)
    }

    @discardableResult
    static func verifyWindow(_ target: ForegroundWindow) throws -> AXUIElement {
        let (window, focused) = try foregroundWindow(
            bundleId: target.bundleId, isolated: target.windowId != nil)
        guard window.processId == target.processId,
            target.matches(title: window.windowTitle, id: window.windowId)
        else { throw ForegroundWindowError() }
        return focused
    }

    static func requireWebItem(
        _ events: VoiceOverAppleEvents, in target: ForegroundWindow, focused: AXUIElement
    ) throws {
        guard let cursor = VoiceOverAppleEvents.property(VoiceOverAppleEvents.voiceOverCursor),
            let property = VoiceOverAppleEvents.property(OSType(pBounds), of: cursor),
            let value = try? events.read(property, timeout: 1),
            let bounds = VoiceOverAppleEvents.decodeBounds(value)
        else { throw WebItemError() }

        let browser = AXUIElementCreateApplication(target.processId)
        AXUIElementSetMessagingTimeout(browser, 0.5)
        var hit: AXUIElement?
        guard
            AXUIElementCopyElementAtPosition(browser, Float(bounds.midX), Float(bounds.midY), &hit)
                == .success,
            var item = hit
        else { throw WebItemError() }

        for _ in 0..<64 {
            guard let role = attribute(item, kAXRoleAttribute as CFString) as? String
            else { throw WebItemError() }
            if role == "AXWebArea" {
                guard let window = attribute(item, kAXWindowAttribute as CFString),
                    CFGetTypeID(window) == AXUIElementGetTypeID()
                else { throw WebItemError() }
                if target.windowId != nil {
                    guard CFEqual(window, focused) else { throw WebItemError() }
                } else {
                    guard
                        windowTitle(unsafeDowncast(window, to: AXUIElement.self))
                            == target.windowTitle
                    else { throw WebItemError() }
                }
                return
            }
            guard let parent = attribute(item, kAXParentAttribute as CFString),
                CFGetTypeID(parent) == AXUIElementGetTypeID()
            else { throw WebItemError() }
            item = unsafeDowncast(parent, to: AXUIElement.self)
        }
        throw WebItemError()
    }

    private static func windowTitle(_ window: AXUIElement) -> String? {
        AXUIElementSetMessagingTimeout(window, 0.5)
        return attribute(window, kAXTitleAttribute as CFString) as? String
    }
}
