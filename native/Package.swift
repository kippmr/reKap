// swift-tools-version: 6.4
import PackageDescription

let package = Package(
    name: "rekap-helper",
    platforms: [.macOS(.v27)],
    products: [
        .executable(name: "rekap-helper", targets: ["rekap-helper"])
    ],
    targets: [
        .executableTarget(
            name: "rekap-helper",
            path: "Sources/rekap-helper",
            swiftSettings: [.swiftLanguageMode(.v6)]
        )
    ]
)
