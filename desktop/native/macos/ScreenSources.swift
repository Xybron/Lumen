import AppKit
import ScreenCaptureKit

// Metadata only. Electron captures pixels only after the operator selects a
// window. Include other Spaces instead of tying discovery to the front desktop.
@main
struct ScreenSources {
    @MainActor static func main() async {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
            let windows = content.windows.filter { window in
                guard let owner = window.owningApplication,
                      let app = NSRunningApplication(processIdentifier: owner.processID) else { return false }
                return window.windowLayer == 0 && window.frame.width >= 80 && window.frame.height >= 50
                    && app.activationPolicy == .regular
            }
            var icons: [pid_t: String] = [:]
            let sources: [[String: Any]] = windows.prefix(200).map { window in
                let owner = window.owningApplication!
                let appName = owner.applicationName
                let title = window.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let name = title.isEmpty ? appName : title
                var icon = ""
                if !CommandLine.arguments.contains("--list") {
                    if let cached = icons[owner.processID] { icon = cached }
                    else if let appIcon = NSRunningApplication(processIdentifier: owner.processID)?.icon {
                        let resized = NSImage(size: NSSize(width: 64, height: 64))
                        resized.lockFocus()
                        appIcon.draw(in: NSRect(x: 0, y: 0, width: 64, height: 64))
                        resized.unlockFocus()
                        if let tiff = resized.tiffRepresentation,
                           let bitmap = NSBitmapImageRep(data: tiff),
                           let png = bitmap.representation(using: .png, properties: [:]) {
                            icon = "data:image/png;base64," + png.base64EncodedString()
                        }
                        icons[owner.processID] = icon
                    }
                }
                return ["id": "window:\(window.windowID):0", "name": name, "appName": appName, "icon": icon]
            }
            let data = try JSONSerialization.data(withJSONObject: sources)
            FileHandle.standardOutput.write(data)
        } catch {
            // Do not put private window titles in diagnostic logs.
            FileHandle.standardError.write(Data("ScreenCaptureKit enumeration failed (\((error as NSError).code)).\n".utf8))
            exit(1)
        }
    }
}
