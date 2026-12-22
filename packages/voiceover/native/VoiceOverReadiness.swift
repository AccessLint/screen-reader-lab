import AppKit
import CoreServices

enum VoiceOverReadinessError: LocalizedError {
    case launchTimeout
    case cursorTimeout
    case processChanged
    case missingCursor

    var errorDescription: String? {
        switch self {
        case .launchTimeout: "VoiceOver did not finish launching within 30 seconds."
        case .cursorTimeout: "VoiceOver did not return a cursor within 30 seconds."
        case .processChanged: "The VoiceOver process changed during startup."
        case .missingCursor: "VoiceOver did not return a cursor value."
        }
    }
}

@MainActor
enum VoiceOverReadiness {
    private static func currentApplication() throws -> NSRunningApplication? {
        let apps = NSRunningApplication.runningApplications(
            withBundleIdentifier: "com.apple.VoiceOver")
        guard apps.count <= 1 else { throw VoiceOverReadinessError.processChanged }
        return apps.first
    }

    static func requireSameApplication(_ app: NSRunningApplication) throws {
        guard !app.isTerminated, app.isEqual(try currentApplication()) else {
            throw VoiceOverReadinessError.processChanged
        }
    }

    static func waitForLaunch(checkRequest: () throws -> Void) async throws -> NSRunningApplication
    {
        let deadline = ContinuousClock.now + .seconds(30)
        let workspace = NSWorkspace.shared
        let (changes, wake) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let apps = workspace.observe(\.runningApplications, options: [.initial, .new]) { _, _ in
            wake.yield()
        }
        let enabled = workspace.observe(\.isVoiceOverEnabled) { _, _ in wake.yield() }
        var launch: NSKeyValueObservation?
        let timer = Task {
            while !Task.isCancelled {
                try await Task.sleep(for: .seconds(1))
                wake.yield()
            }
        }
        defer {
            timer.cancel()
            launch?.invalidate()
            enabled.invalidate()
            apps.invalidate()
            wake.finish()
        }

        var target: NSRunningApplication?
        for await _ in changes {
            try checkRequest()
            guard ContinuousClock.now < deadline else { break }
            if let target {
                try requireSameApplication(target)
            } else if let app = try currentApplication() {
                target = app
                launch = app.observe(\.isFinishedLaunching) { _, _ in wake.yield() }
            }
            if let target, target.isFinishedLaunching, workspace.isVoiceOverEnabled {
                return target
            }
        }
        throw VoiceOverReadinessError.launchTimeout
    }

    private static func canRetry(_ error: Error) -> Bool {
        if case VoiceOverReadinessError.missingCursor = error { return true }
        if case CocoaError.coderValueNotFound = error { return true }
        let status = error as NSError
        return status.domain == NSOSStatusErrorDomain
            && [Int(errAETimeout), Int(errAENoSuchObject)].contains(status.code)
    }

    static func waitForCursor<Result>(
        timeout: Duration = .seconds(30),
        retryInterval: Duration = .seconds(1),
        validate: () throws -> Void,
        probe: () async throws -> Result
    ) async throws -> Result {
        let clock = ContinuousClock()
        let deadline = clock.now + timeout
        while clock.now < deadline {
            try validate()
            do {
                let result = try await probe()
                try validate()
                guard clock.now < deadline else { break }
                return result
            } catch  where canRetry(error) {
                try await clock.sleep(until: min(clock.now + retryInterval, deadline))
            }
        }
        throw VoiceOverReadinessError.cursorTimeout
    }
}
