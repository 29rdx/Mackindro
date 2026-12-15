import SwiftUI

struct NotificationsMediaView: View {
    @EnvironmentObject var state: MackindroState
    var mode: MackindroSection

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if mode == .notifications {
                    Text("Mirrored Android Notifications")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(LiquidGlass.textPrimary)

                    ForEach($state.notifications) { $notif in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text(notif.appName.uppercased())
                                    .font(.system(size: 10, weight: .semibold))
                                    .tracking(1.1)
                                    .foregroundStyle(LiquidGlass.textMuted)
                                Spacer()
                                Text(notif.timestamp.formatted(date: .omitted, time: .shortened))
                                    .font(.system(size: 11))
                                    .foregroundStyle(LiquidGlass.textMuted)
                            }
                            Text(notif.title)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(LiquidGlass.textPrimary)
                            Text(notif.body)
                                .font(.system(size: 13))
                                .foregroundStyle(LiquidGlass.textSecondary)

                            if notif.replied {
                                Text("Replied from MacBook")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(LiquidGlass.pureWhite)
                            } else {
                                HStack(spacing: 10) {
                                    TextField("Quick reply...", text: $notif.replyDraft)
                                        .textFieldStyle(.plain)
                                        .padding(8)
                                        .liquidGlassCard(cornerRadius: 8)
                                    Button("Send Reply") {
                                        state.sendQuickReply(notificationId: notif.id)
                                    }
                                    .buttonStyle(MonochromeButtonStyle(inverted: true))
                                }
                            }
                        }
                        .padding(16)
                        .liquidGlassCard()
                    }
                } else {
                    // Calls, Media & Webcam Passthrough
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Media Playback Control")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)
                        Text(state.nowPlayingTitle)
                            .font(.system(size: 13))
                            .foregroundStyle(LiquidGlass.textSecondary)

                        HStack(spacing: 12) {
                            Button("Previous") { state.sendEncryptedRelay(channel: "media_control", payload: ["cmd": "prev"]) }
                                .buttonStyle(MonochromeButtonStyle())
                            Button(state.isPlayingMedia ? "Pause" : "Play") {
                                state.isPlayingMedia.toggle()
                                state.sendEncryptedRelay(channel: "media_control", payload: ["cmd": state.isPlayingMedia ? "play" : "pause"])
                            }
                            .buttonStyle(MonochromeButtonStyle(inverted: true))
                            Button("Next") { state.sendEncryptedRelay(channel: "media_control", payload: ["cmd": "next"]) }
                                .buttonStyle(MonochromeButtonStyle())
                        }
                    }
                    .padding(20)
                    .liquidGlassCard(elevated: true)

                    VStack(alignment: .leading, spacing: 14) {
                        Text("Continuity Camera & Mic Passthrough")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)
                        Text("Use your Android phone's rear/front camera and microphone as MacBook inputs.")
                            .font(.system(size: 12))
                            .foregroundStyle(LiquidGlass.textSecondary)

                        Toggle("Android Camera Passthrough", isOn: $state.webcamPassthroughEnabled)
                        Toggle("Android Microphone Passthrough", isOn: $state.micPassthroughEnabled)
                    }
                    .padding(20)
                    .liquidGlassCard()
                }
            }
            .padding(24)
        }
    }
}
