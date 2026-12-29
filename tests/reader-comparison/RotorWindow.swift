import AppKit

struct ObservationError: Error {
    let message: String
}

@main
struct RotorWindow {
    @MainActor
    static func main() throws {
        let windows = try VoiceOverRotor.windows()
        guard windows.count <= 1 else { throw ObservationError(message: "Ambiguous rotor window") }
        print(windows.first ?? 0)
    }
}
