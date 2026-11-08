// swift-tools-version: 6.4
import PackageDescription

let package = Package(
    name: "kap-helper",
    platforms: [.macOS(.v27)],
    products: [
        .executable(name: "kap-helper", targets: ["kap-helper"])
    ],
    targets: [
        .executableTarget(
            name: "kap-helper",
            path: "Sources/kap-helper",
            swiftSettings: [.swiftLanguageMode(.v6)]
        )
    ]
)
