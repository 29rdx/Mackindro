// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MackindroMac",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "MackindroMac", targets: ["MackindroMac"])
    ],
    targets: [
        .executableTarget(
            name: "MackindroMac",
            path: "Sources/MackindroMac"
        )
    ]
)
