// swift-tools-version: 6.4
import PackageDescription

let package = Package(
    name: "reKap",
    platforms: [.macOS(.v27)],
    products: [
        .executable(name: "rekap-helper", targets: ["rekap-helper"]),
        .executable(name: "reKap", targets: ["reKap"]),
        .executable(name: "rekap-cli", targets: ["rekap-cli"]),
        .library(name: "ReKapCore", targets: ["ReKapCore"]),
    ],
    targets: [
        .executableTarget(
            name: "rekap-helper",
            path: "Sources/rekap-helper",
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
        // reKap's logic that needs no window, so it can be tested without the app
        .target(
            name: "ReKapCore",
            path: "Sources/ReKapCore",
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
        // The app: windows, the menu bar item, recording and exports, around the pages of renderer/
        .target(
            name: "ReKapApp",
            dependencies: ["ReKapCore"],
            path: "Sources/ReKapApp",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .executableTarget(
            name: "reKap",
            dependencies: ["ReKapApp"],
            path: "Sources/reKap",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        // The `rekap` command for agents and scripts, which asks the running app (docs/agents.md)
        .executableTarget(
            name: "rekap-cli",
            dependencies: ["ReKapCore"],
            path: "Sources/rekap-cli",
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
        .testTarget(
            name: "ReKapAppTests",
            dependencies: ["ReKapApp", "ReKapCore"],
            path: "Tests/ReKapAppTests",
            resources: [.copy("Fixtures")],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .testTarget(
            name: "ReKapCoreTests",
            dependencies: ["ReKapCore"],
            path: "Tests/ReKapCoreTests",
            resources: [.copy("Fixtures")],
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
    ]
)
