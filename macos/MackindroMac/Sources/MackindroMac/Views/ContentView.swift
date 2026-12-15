import SwiftUI

struct ContentView: View {
    @EnvironmentObject var state: MackindroState

    var body: some View {
        ZStack {
            FrostedGlassBackground(material: .hudWindow, blendingMode: .behindWindow)
                .ignoresSafeArea()

            HStack(spacing: 0) {
                // Monochromatic Frosted Sidebar
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("MACKINDRO")
                            .font(.system(size: 15, weight: .bold))
                            .tracking(2.2)
                            .foregroundStyle(LiquidGlass.pureWhite)
                        Text("E2EE Continuity")
                            .font(.system(size: 11))
                            .foregroundStyle(LiquidGlass.textMuted)
                    }
                    .padding(.horizontal, 12)
                    .padding(.top, 16)

                    VStack(spacing: 6) {
                        ForEach(MackindroSection.allCases) { section in
                            Button {
                                state.selectedSection = section
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: section.icon)
                                        .frame(width: 18)
                                    Text(section.rawValue)
                                        .font(.system(size: 13, weight: state.selectedSection == section ? .semibold : .regular))
                                    Spacer()
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .foregroundStyle(state.selectedSection == section ? LiquidGlass.pureBlack : LiquidGlass.textSecondary)
                                .background(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .fill(state.selectedSection == section ? LiquidGlass.pureWhite : Color.clear)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    Spacer()

                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(state.isRelayConnected ? LiquidGlass.pureWhite : LiquidGlass.textMuted)
                                .frame(width: 7, height: 7)
                            Text(state.pairedAndroidName)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(LiquidGlass.textPrimary)
                        }
                        Text(state.isRelayConnected ? "Relay E2EE Active" : "Local / Standby")
                            .font(.system(size: 10))
                            .foregroundStyle(LiquidGlass.textMuted)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .liquidGlassCard(cornerRadius: 12)
                }
                .padding(14)
                .frame(width: 225)
                .background(Color.black.opacity(0.28))

                Divider()
                    .overlay(LiquidGlass.hairline)

                // Main Workspace
                VStack(spacing: 0) {
                    HStack {
                        Text(state.selectedSection.rawValue)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)
                        Spacer()
                        Text(state.statusBanner)
                            .font(.system(size: 11))
                            .foregroundStyle(LiquidGlass.textSecondary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .liquidGlassCard(cornerRadius: 20)
                    }
                    .padding(.horizontal, 24)
                    .padding(.vertical, 14)

                    Divider()
                        .overlay(LiquidGlass.hairline)

                    Group {
                        switch state.selectedSection {
                        case .pairing:
                            PairingView()
                        case .mirror:
                            MirrorControlView()
                        case .files, .clipboard:
                            FilesClipboardView(mode: state.selectedSection)
                        case .notifications, .media:
                            NotificationsMediaView(mode: state.selectedSection)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .frame(minWidth: 960, minHeight: 640)
        .preferredColorScheme(.dark)
    }
}
