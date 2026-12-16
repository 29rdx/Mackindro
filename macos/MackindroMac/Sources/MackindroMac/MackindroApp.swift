import SwiftUI
import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

@main
struct MackindroApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var state = MackindroState()

    var body: some Scene {
        WindowGroup("Mackindro") {
            ContentView()
                .environmentObject(state)
        }
        .windowStyle(.hiddenTitleBar)

        // Link Ring Menu Bar Quick-Action Tray
        MenuBarExtra("Mackindro", systemImage: "circle.dotted.and.circle") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Mackindro Link Ring")
                    .font(.headline)
                Divider()
                Button("Sync Clipboard Now") {
                    state.selectedSection = .clipboard
                }
                Button("Remote Unlock Android") {
                    state.selectedSection = .mirror
                }
                Button("Send File to Android") {
                    state.selectedSection = .files
                }
                Divider()
                Button("Quit Mackindro") {
                    NSApplication.shared.terminate(nil)
                }
            }
            .padding(10)
        }
    }
}
