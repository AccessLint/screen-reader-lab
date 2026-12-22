import AppKit
import CoreServices

@main
@MainActor
enum VoiceOverReadinessTests {
    static func main() async throws {
        var attempts = 0
        let result = try await VoiceOverReadiness.waitForCursor(
            retryInterval: .zero, validate: {}
        ) {
            attempts += 1
            switch attempts {
            case 1: throw VoiceOverReadinessError.missingCursor
            case 2: throw NSError(domain: NSOSStatusErrorDomain, code: Int(errAETimeout))
            case 3: throw CocoaError(.coderValueNotFound)
            default: return "verified"
            }
        }
        precondition(result == "verified" && attempts == 4)

        attempts = 0
        let permission = try await VoiceOverReadiness.waitForCursor(validate: {}) {
            attempts += 1
            return "automation"
        }
        precondition(permission == "automation" && attempts == 1)

        do {
            _ = try await VoiceOverReadiness.waitForCursor(validate: {}) {
                throw NSError(domain: NSOSStatusErrorDomain, code: Int(errAEEventNotPermitted))
            }
            fatalError("Expected an immediate permission error")
        } catch let error as NSError {
            precondition(error.code == Int(errAEEventNotPermitted))
        }

        var replaced = false
        do {
            _ = try await VoiceOverReadiness.waitForCursor {
                if replaced { throw VoiceOverReadinessError.processChanged }
            } probe: {
                replaced = true
                return "verified"
            }
            fatalError("Accepted a result from a replaced application")
        } catch VoiceOverReadinessError.processChanged {}

        do {
            _ = try await VoiceOverReadiness.waitForCursor(timeout: .milliseconds(20), validate: {})
            {
                try await Task.sleep(for: .milliseconds(30))
                return "verified"
            }
            fatalError("Accepted a late result")
        } catch VoiceOverReadinessError.cursorTimeout {}

        do {
            _ = try await VoiceOverReadiness.waitForCursor(timeout: .milliseconds(20), validate: {})
            {
                throw VoiceOverReadinessError.missingCursor
            }
            fatalError("Expected the retry deadline to expire")
        } catch VoiceOverReadinessError.cursorTimeout {}
    }
}
