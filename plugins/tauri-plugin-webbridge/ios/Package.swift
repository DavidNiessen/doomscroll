// swift-tools-version:5.3

import PackageDescription

let package = Package(
    name: "tauri-plugin-webbridge",
    platforms: [
        // `callAsyncJavaScript` needs iOS 14; isolated profiles need iOS 17
        // and are feature-checked at runtime.
        .iOS(.v14),
    ],
    products: [
        .library(
            name: "tauri-plugin-webbridge",
            type: .static,
            targets: ["tauri-plugin-webbridge"])
    ],
    dependencies: [
        // Copied here by the plugin's build script when cargo builds for iOS.
        .package(name: "Tauri", path: "../.tauri/tauri-api")
    ],
    targets: [
        .target(
            name: "tauri-plugin-webbridge",
            dependencies: [
                .byName(name: "Tauri")
            ],
            path: "Sources")
    ]
)
