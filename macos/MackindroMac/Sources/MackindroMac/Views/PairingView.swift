import SwiftUI

struct PairingView: View {
    @EnvironmentObject var state: MackindroState

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .top, spacing: 20) {
                    // QR Code + 6-digit Security Code Card
                    VStack(alignment: .leading, spacing: 14) {
                        Text("QR & Security Code Pairing")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(LiquidGlass.textPrimary)
                        Text("Scan with Mackindro Android or enter the 6-digit security code for zero-range E2EE sync.")
                            .font(.system(size: 12))
                            .foregroundStyle(LiquidGlass.textSecondary)

                        HStack(spacing: 18) {
                            if let qr = state.qrImage {
                                Image(nsImage: qr)
                                    .interpolation(.none)
                                    .resizable()
                                    .frame(width: 156, height: 156)
                                    .padding(10)
                                    .background(Color.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            }

                            VStack(alignment: .leading, spacing: 10) {
                                Text("SECURITY CODE")
                                    .font(.system(size: 10, weight: .semibold))
                                    .tracking(1.4)
                                    .foregroundStyle(LiquidGlass.textMuted)
                                Text(state.securityCode)
                                    .font(.system(size: 32, weight: .bold, design: .monospaced))
                                    .foregroundStyle(LiquidGlass.pureWhite)
                                    .monospacedDigit()

                                Text(state.qrPayload)
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(LiquidGlass.textSecondary)
                                    .textSelection(.enabled)

                                Button("Regenerate Code") {
                                    Task {
                                        if state.isAuthenticated {
                                            await state.createPairingSession()
                                        } else {
                                            await state.startInstantSession()
                                        }
                                    }
                                }
                                .buttonStyle(MonochromeButtonStyle())
                            }
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .liquidGlassCard(elevated: true)

                    // Bluetooth Low Energy Discovery Card
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Text("Bluetooth Proximity")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(LiquidGlass.textPrimary)
                            Spacer()
                            Text(state.bluetoothManager.bluetoothStateText)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(LiquidGlass.textSecondary)
                        }

                        if state.bluetoothManager.nearbyDevices.isEmpty {
                            Text("No nearby Android peripherals detected yet. Ensure Mackindro Android is open.")
                                .font(.system(size: 12))
                                .foregroundStyle(LiquidGlass.textMuted)
                                .padding(.vertical, 16)
                        } else {
                            ForEach(state.bluetoothManager.nearbyDevices) { dev in
                                HStack {
                                    Image(systemName: "iphone.radiowaves.left.and.right")
                                        .foregroundStyle(LiquidGlass.pureWhite)
                                    VStack(alignment: .leading) {
                                        Text(dev.name)
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(LiquidGlass.textPrimary)
                                        Text("RSSI \(dev.rssi) dBm")
                                            .font(.system(size: 11))
                                            .foregroundStyle(LiquidGlass.textMuted)
                                    }
                                    Spacer()
                                    Button("Pair") {
                                        state.pairedAndroidName = dev.name
                                        state.pairedAndroidId = dev.id.uuidString
                                        state.statusBanner = "Paired via Bluetooth with \(dev.name)"
                                    }
                                    .buttonStyle(MonochromeButtonStyle(inverted: true))
                                }
                                .padding(10)
                                .liquidGlassCard(cornerRadius: 12)
                            }
                        }

                        HStack {
                            Button(state.bluetoothManager.isScanning ? "Stop Scan" : "Scan Bluetooth") {
                                if state.bluetoothManager.isScanning {
                                    state.bluetoothManager.stopDiscovery()
                                } else {
                                    state.bluetoothManager.startDiscovery()
                                }
                            }
                            .buttonStyle(MonochromeButtonStyle(inverted: true))
                        }
                    }
                    .padding(20)
                    .frame(width: 340, alignment: .leading)
                    .liquidGlassCard()
                }

                // Account & Gmail Remote Relay Card
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Zero-Range Cloud Relay & Gmail Sign-In")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(LiquidGlass.textPrimary)
                            Text("Connect over any distance with end-to-end encrypted WebSocket relay.")
                                .font(.system(size: 12))
                                .foregroundStyle(LiquidGlass.textSecondary)
                        }
                        Spacer()
                        if state.isAuthenticated {
                            Label(state.userEmail, systemImage: "checkmark.shield.fill")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(LiquidGlass.pureWhite)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .liquidGlassCard(cornerRadius: 20)
                        }
                    }

                    HStack(spacing: 12) {
                        TextField("Email", text: $state.loginEmailInput)
                            .textFieldStyle(.plain)
                            .padding(10)
                            .liquidGlassCard(cornerRadius: 10)
                        SecureField("Password", text: $state.loginPasswordInput)
                            .textFieldStyle(.plain)
                            .padding(10)
                            .liquidGlassCard(cornerRadius: 10)

                        Button("Create Account") {
                            Task { await state.registerAndSignIn(email: state.loginEmailInput, password: state.loginPasswordInput) }
                        }
                        .buttonStyle(MonochromeButtonStyle())

                        Button("Sign In") {
                            Task { await state.signIn(email: state.loginEmailInput, password: state.loginPasswordInput) }
                        }
                        .buttonStyle(MonochromeButtonStyle(inverted: true))

                        Button("Connect with Gmail") {
                            state.showGmailSheet = true
                        }
                        .buttonStyle(MonochromeButtonStyle())
                    }
                }
                .padding(20)
                .liquidGlassCard()
            }
            .padding(24)
        }
        .sheet(isPresented: $state.showGmailSheet) {
            VStack(alignment: .leading, spacing: 14) {
                Text("Connect with Gmail (Google OAuth ID Token)")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(LiquidGlass.textPrimary)
                Text("Paste your Google OAuth ID token from the Mackindro sign-in flow.")
                    .font(.system(size: 12))
                    .foregroundStyle(LiquidGlass.textSecondary)
                TextField("Google ID Token", text: $state.googleIdTokenInput)
                    .textFieldStyle(.plain)
                    .padding(10)
                    .liquidGlassCard(cornerRadius: 10)
                HStack {
                    Spacer()
                    Button("Cancel") { state.showGmailSheet = false }
                        .buttonStyle(MonochromeButtonStyle())
                    Button("Verify & Connect") {
                        state.showGmailSheet = false
                        Task { await state.signInWithGoogle(idToken: state.googleIdTokenInput) }
                    }
                    .buttonStyle(MonochromeButtonStyle(inverted: true))
                }
            }
            .padding(22)
            .frame(width: 420)
            .background(FrostedGlassBackground())
        }
    }
}
