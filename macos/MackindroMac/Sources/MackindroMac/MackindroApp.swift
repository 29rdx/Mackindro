import SwiftUI

@main
struct MackindroApp: App {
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
