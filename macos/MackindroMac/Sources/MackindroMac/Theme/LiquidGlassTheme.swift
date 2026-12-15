import SwiftUI
import AppKit

/// Strict monochromatic black-and-white Frosted Liquid Glass theme.
/// Zero chromatic accent colors (no blue, no violet, no neon).
enum LiquidGlass {
    static let canvasBg = Color(white: 0.05)
    static let surfacePrimary = Color.white.opacity(0.06)
    static let surfaceElevated = Color.white.opacity(0.11)
    static let hairline = Color.white.opacity(0.14)
    static let hairlineStrong = Color.white.opacity(0.28)
    static let textPrimary = Color(white: 0.97)
    static let textSecondary = Color(white: 0.68)
    static let textMuted = Color(white: 0.45)
    static let pureWhite = Color.white
    static let pureBlack = Color.black
}

struct FrostedGlassBackground: NSViewRepresentable {
    var material: NSVisualEffectView.Material = .hudWindow
    var blendingMode: NSVisualEffectView.BlendingMode = .behindWindow

    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = material
        view.blendingMode = blendingMode
        view.state = .active
        view.appearance = NSAppearance(named: .darkAqua)
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = material
        nsView.blendingMode = blendingMode
    }
}

struct LiquidGlassCard: ViewModifier {
    var cornerRadius: CGFloat = 18
    var elevated: Bool = false

    func body(content: Content) -> some View {
        content
            .background(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .fill(elevated ? LiquidGlass.surfaceElevated : LiquidGlass.surfacePrimary)
                    )
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(
                        LinearGradient(
                            colors: [LiquidGlass.hairlineStrong, LiquidGlass.hairline, Color.white.opacity(0.05)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1
                    )
            )
    }
}

extension View {
    func liquidGlassCard(cornerRadius: CGFloat = 18, elevated: Bool = false) -> some View {
        modifier(LiquidGlassCard(cornerRadius: cornerRadius, elevated: elevated))
    }
}

struct MonochromeButtonStyle: ButtonStyle {
    var inverted: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .foregroundStyle(inverted ? LiquidGlass.pureBlack : LiquidGlass.textPrimary)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(inverted ? LiquidGlass.pureWhite : LiquidGlass.surfaceElevated)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(LiquidGlass.hairlineStrong, lineWidth: 1)
            )
            .opacity(configuration.isPressed ? 0.78 : 1.0)
            .scaleEffect(configuration.isPressed ? 0.98 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
