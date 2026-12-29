import AppKit
import Foundation

@main
@MainActor
private enum GuidepupWebItem {
    static func main() {
        let arguments = CommandLine.arguments
        let readers = NSRunningApplication.runningApplications(
            withBundleIdentifier: "com.apple.VoiceOver")
        guard arguments.count == 3, let pid = pid_t(arguments[1]), pid > 0,
            let id = CGWindowID(arguments[2]), id > 0, readers.count == 1,
            let reader = readers.first
        else { exit(1) }

        let target = ForegroundWindow(
            bundleId: "com.apple.Safari", processId: pid, windowTitle: "", windowId: id)
        let events = VoiceOverAppleEvents(processIdentifier: reader.processIdentifier)
        guard events.permission() == noErr else { exit(1) }
        do {
            let focused = try VoiceOverDesktop.verifyWindow(target)
            try VoiceOverDesktop.requireWebItem(events, in: target, focused: focused)
            try VoiceOverDesktop.verifyWindow(target)
        } catch is WebItemError {
            exit(2)
        } catch {
            exit(1)
        }
    }
}
