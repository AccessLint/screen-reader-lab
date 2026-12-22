import AppKit
import CoreImage
import ImageIO
@preconcurrency import ScreenCaptureKit

@main
@MainActor
enum WindowPreview {
    private static var authorized: Bool {
        VoiceOverDesktop.hasAccessibility(prompt: false) && CGPreflightScreenCaptureAccess()
    }

    private static func verify(_ target: ForegroundWindow) {
        guard authorized else { exit(6) }
        guard (try? VoiceOverDesktop.verifyWindow(target)) != nil else { exit(3) }
    }

    static func main() async {
        let env = ProcessInfo.processInfo.environment
        guard env["RUNNER_ENVIRONMENT"] == "github-hosted",
            env["GITHUB_EVENT_NAME"] == "workflow_dispatch",
            env["WORKFLOW_REPOSITORY"] == "AccessLint/screen-reader-lab"
        else { exit(1) }

        let args = CommandLine.arguments
        if args.count == 2 && args[1] == "--check" {
            exit(authorized ? 0 : 2)
        }
        guard args.count == 3, let pid = pid_t(args[1]), pid > 0, String(pid) == args[1],
            let id = CGWindowID(args[2]), id != kCGNullWindowID, String(id) == args[2]
        else { exit(1) }
        let target = ForegroundWindow(
            bundleId: "com.apple.Safari", processId: pid, windowTitle: "", windowId: id)
        verify(target)

        guard
            let content = try? await SCShareableContent.excludingDesktopWindows(
                true, onScreenWindowsOnly: true)
        else { exit(4) }
        let windows = content.windows.filter {
            $0.owningApplication?.processID == pid
                && $0.owningApplication?.bundleIdentifier == target.bundleId && $0.windowLayer == 0
        }
        guard windows.count == 1, let browser = windows.first, browser.windowID == id,
            let display = content.displays.first(where: { $0.frame.intersects(browser.frame) })
        else { exit(3) }
        let region = display.frame.intersection(browser.frame)
        guard !region.isEmpty else { exit(3) }
        let overlays = content.windows.filter {
            $0.owningApplication?.bundleIdentifier == "com.apple.VoiceOver"
                && $0.frame.intersects(region)
        }
        let filter = SCContentFilter(display: display, including: [browser] + overlays)
        let config = SCStreamConfiguration()
        let scale = min(1, 960 / region.width, 720 / region.height)
        config.width = max(2, Int(region.width * scale))
        config.height = max(2, Int(region.height * scale))
        config.sourceRect = region.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
        config.includeChildWindows = false
        config.ignoreShadowsDisplay = true
        config.showsCursor = false
        config.capturesAudio = false
        config.captureMicrophone = false

        verify(target)
        guard
            let image = try? await SCScreenshotManager.captureImage(
                contentFilter: filter, configuration: config)
        else { exit(4) }
        verify(target)
        guard let rgb = CGColorSpace(name: CGColorSpace.sRGB),
            let jpeg = CIContext().jpegRepresentation(
                of: CIImage(cgImage: image), colorSpace: rgb,
                options: [
                    kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.7
                ]), jpeg.count <= 300_000
        else { exit(5) }
        FileHandle.standardOutput.write(jpeg)
    }
}
