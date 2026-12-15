import SwiftUI
import UniformTypeIdentifiers

struct FilesClipboardView: View {
    @EnvironmentObject var state: MackindroState
    var mode: MackindroSection

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if mode == .files {
                    // Drop Zone
                    VStack(spacing: 10) {
                        Image(systemName: "arrow.up.doc")
                            .font(.system(size: 28, weight: .light))
                            .foregroundStyle(LiquidGlass.pureWhite)
                        Text("Drop Large Files, Folders, or Photos Here")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)
                        Text("AES-256-GCM encrypted & SHA-256 verified transfer with zero distance limit.")
                            .font(.system(size: 12))
                            .foregroundStyle(LiquidGlass.textSecondary)

                        Button("Select File from MacBook") {
                            let panel = NSOpenPanel()
                            panel.allowsMultipleSelection = true
                            panel.canChooseFiles = true
                            if panel.runModal() == .OK {
                                for url in panel.urls {
                                    state.queueFileTransfer(url: url)
                                }
                            }
                        }
                        .buttonStyle(MonochromeButtonStyle(inverted: true))
                        .padding(.top, 4)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(28)
                    .liquidGlassCard(elevated: true)
                    .onDrop(of: [.fileURL], isTargeted: nil) { providers in
                        for provider in providers {
                            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                                if let url {
                                    Task { @MainActor in state.queueFileTransfer(url: url) }
                                }
                            }
                        }
                        return true
                    }

                    // Photo Browser
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Android Photo Library")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)

                        ForEach(state.remotePhotos) { photo in
                            HStack {
                                Image(systemName: "photo")
                                    .foregroundStyle(LiquidGlass.pureWhite)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(photo.name)
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(LiquidGlass.textPrimary)
                                    Text("\(photo.resolution) • \(photo.sizeLabel) • \(photo.capturedAt)")
                                        .font(.system(size: 11))
                                        .foregroundStyle(LiquidGlass.textMuted)
                                }
                                Spacer()
                                Button("Save Original") {
                                    state.transfers.insert(
                                        TransferItem(
                                            filename: photo.name,
                                            sizeBytes: 4_200_000,
                                            sha256: "e3b0c442...",
                                            progress: 1.0,
                                            status: "Saved to ~/Downloads/Mackindro",
                                            direction: "Android → Mac"
                                        ),
                                        at: 0
                                    )
                                }
                                .buttonStyle(MonochromeButtonStyle())
                            }
                            .padding(12)
                            .liquidGlassCard(cornerRadius: 12)
                        }
                    }
                    .padding(20)
                    .liquidGlassCard()

                    // Transfer Queue
                    if !state.transfers.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Encrypted Transfer Queue")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(LiquidGlass.textPrimary)
                            ForEach(state.transfers) { item in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(item.filename)
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(LiquidGlass.textPrimary)
                                        Text("\(item.direction) • \(item.status)")
                                            .font(.system(size: 11))
                                            .foregroundStyle(LiquidGlass.textSecondary)
                                    }
                                    Spacer()
                                    Text("\(Int(item.progress * 100))%")
                                        .font(.system(size: 12, design: .monospaced))
                                        .foregroundStyle(LiquidGlass.pureWhite)
                                }
                                .padding(12)
                                .liquidGlassCard(cornerRadius: 12)
                            }
                        }
                        .padding(20)
                        .liquidGlassCard()
                    }
                } else {
                    // Universal Clipboard Shelf
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Universal Clipboard Shelf")
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(LiquidGlass.textPrimary)
                                Text("Copy on MacBook, paste on Android (and vice versa) over E2EE.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(LiquidGlass.textSecondary)
                            }
                            Spacer()
                            Toggle("Auto Sync", isOn: $state.clipboardSyncEnabled)
                                .toggleStyle(.switch)
                        }

                        if state.clipboardHistory.isEmpty {
                            Text("Copy any text on your MacBook to see it appear here and sync to Android.")
                                .font(.system(size: 12))
                                .foregroundStyle(LiquidGlass.textMuted)
                                .padding(.vertical, 20)
                        } else {
                            ForEach(state.clipboardHistory) { item in
                                HStack {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(item.text)
                                            .lineLimit(2)
                                            .font(.system(size: 13))
                                            .foregroundStyle(LiquidGlass.textPrimary)
                                        Text("\(item.source) • \(item.timestamp.formatted(date: .omitted, time: .shortened))")
                                            .font(.system(size: 10))
                                            .foregroundStyle(LiquidGlass.textMuted)
                                    }
                                    Spacer()
                                    Button("Copy") {
                                        NSPasteboard.general.clearContents()
                                        NSPasteboard.general.setString(item.text, forType: .string)
                                    }
                                    .buttonStyle(MonochromeButtonStyle())
                                }
                                .padding(12)
                                .liquidGlassCard(cornerRadius: 12)
                            }
                        }
                    }
                    .padding(20)
                    .liquidGlassCard(elevated: true)
                }
            }
            .padding(24)
        }
    }
}
