import SwiftUI

struct MirrorControlView: View {
    @EnvironmentObject var state: MackindroState

    var body: some View {
        HStack(spacing: 24) {
            // Interactive Phone Display Canvas
            VStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 34, style: .continuous)
                        .fill(Color.black.opacity(0.85))
                        .overlay(
                            RoundedRectangle(cornerRadius: 34, style: .continuous)
                                .strokeBorder(LiquidGlass.hairlineStrong, lineWidth: 1.5)
                        )

                    VStack(spacing: 18) {
                        HStack {
                            Text("18:24")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(LiquidGlass.textSecondary)
                            Spacer()
                            Image(systemName: state.isPhoneLocked ? "lock.fill" : "lock.open.fill")
                                .font(.system(size: 11))
                                .foregroundStyle(LiquidGlass.pureWhite)
                        }
                        .padding(.horizontal, 24)
                        .padding(.top, 16)

                        Spacer()

                        if state.isPhoneLocked {
                            Image(systemName: "lock.circle")
                                .font(.system(size: 48, weight: .thin))
                                .foregroundStyle(LiquidGlass.pureWhite)
                            Text("Android Locked")
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(LiquidGlass.textPrimary)
                            Text("Unlock remotely from your MacBook without touching your phone.")
                                .font(.system(size: 11))
                                .multilineTextAlignment(.center)
                                .foregroundStyle(LiquidGlass.textMuted)
                                .padding(.horizontal, 28)
                        } else {
                            VStack(spacing: 14) {
                                Text(state.isMirroringActive ? "Live Display Active (E2EE)" : "Ready to Mirror")
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(LiquidGlass.pureWhite)

                                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 14) {
                                    ForEach(["Messages", "Photos", "Files", "Camera", "Notes", "Browser"], id: \.self) { app in
                                        Button {
                                            state.lastRemoteInput = "Launched \(app) on Android"
                                            state.sendEncryptedRelay(channel: "input_event", payload: ["type": "launch_app", "app": app])
                                        } label: {
                                            VStack(spacing: 6) {
                                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                    .fill(LiquidGlass.surfaceElevated)
                                                    .frame(width: 48, height: 48)
                                                    .overlay(
                                                        RoundedRectangle(cornerRadius: 12)
                                                            .strokeBorder(LiquidGlass.hairline, lineWidth: 1)
                                                    )
                                                    .overlay(
                                                        Text(String(app.prefix(1)))
                                                            .font(.system(size: 16, weight: .semibold))
                                                            .foregroundStyle(LiquidGlass.pureWhite)
                                                    )
                                                Text(app)
                                                    .font(.system(size: 10))
                                                    .foregroundStyle(LiquidGlass.textSecondary)
                                            }
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                                .padding(.horizontal, 20)
                            }
                        }

                        Spacer()

                        Capsule()
                            .fill(LiquidGlass.hairlineStrong)
                            .frame(width: 90, height: 4)
                            .padding(.bottom, 12)
                    }
                }
                .frame(width: 280, height: 540)
                .contentShape(Rectangle())
                .onTapGesture { location in
                    state.sendRemoteTap(x: location.x, y: location.y)
                }
            }

            // Remote Unlock & Navigation Controls
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Remote Unlock & Display Control")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(LiquidGlass.textPrimary)
                    Text("Full touch, keyboard, and unlock control over encrypted local Wi-Fi or global relay.")
                        .font(.system(size: 12))
                        .foregroundStyle(LiquidGlass.textSecondary)

                    HStack(spacing: 10) {
                        SecureField("Android PIN", text: $state.remotePinInput)
                            .textFieldStyle(.plain)
                            .padding(10)
                            .frame(width: 160)
                            .liquidGlassCard(cornerRadius: 10)

                        Button("Unlock Smartphone") {
                            state.unlockPhone()
                        }
                        .buttonStyle(MonochromeButtonStyle(inverted: true))

                        Button(state.isMirroringActive ? "Pause Mirror" : "Start Mirror") {
                            state.isMirroringActive.toggle()
                        }
                        .buttonStyle(MonochromeButtonStyle())
                    }
                }
                .padding(20)
                .liquidGlassCard(elevated: true)

                VStack(alignment: .leading, spacing: 12) {
                    Text("Hardware Navigation")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(LiquidGlass.textPrimary)

                    HStack(spacing: 10) {
                        Button("Back") { state.sendEncryptedRelay(channel: "input_event", payload: ["key": "back"]) }
                            .buttonStyle(MonochromeButtonStyle())
                        Button("Home") { state.sendEncryptedRelay(channel: "input_event", payload: ["key": "home"]) }
                            .buttonStyle(MonochromeButtonStyle())
                        Button("Recents") { state.sendEncryptedRelay(channel: "input_event", payload: ["key": "recents"]) }
                            .buttonStyle(MonochromeButtonStyle())
                        Button("Lock") {
                            state.isPhoneLocked = true
                            state.sendEncryptedRelay(channel: "input_event", payload: ["key": "lock"])
                        }
                        .buttonStyle(MonochromeButtonStyle())
                    }

                    Text("Telemetry: \(state.lastRemoteInput)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(LiquidGlass.textMuted)
                }
                .padding(20)
                .liquidGlassCard()

                Spacer()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(24)
    }
}
