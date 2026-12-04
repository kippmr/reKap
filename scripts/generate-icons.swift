#!/usr/bin/env swift
// Draws every reKap icon from code, so the artwork has one source:
//
//   build/icon.icns                         app icon (Dock, Finder, DMG)
//   renderer/assets/rekap-icon.png          the same icon for in-app dialogs
//   static/menubarDefaultTemplate*.png      menu bar: idle
//   static/pauseTemplate*.png               menu bar: recording paused
//   static/menubar-loading/loading_*.png    menu bar: 64 frames from idle to recording
//
// Run from the repository root: `pnpm icons` (or `swift scripts/generate-icons.swift`).
import AppKit
import CoreGraphics
import Foundation

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)

// MARK: - Design

// The mark is an open ring: a circle with a gap at the top right, in two flat colours that meet
// at the bottom left, opposite the gap.
let gapCentre = -45.0 // degrees, clockwise from the positive x axis (y points down)
let gapSize = 60.0
let orange = CGColor(srgbRed: 1.0, green: 0.541, blue: 0.239, alpha: 1) // #FF8A3D
let pink = CGColor(srgbRed: 0.941, green: 0.188, blue: 0.431, alpha: 1) // #F0306E
let graphiteTop = CGColor(srgbRed: 0.204, green: 0.196, blue: 0.239, alpha: 1) // #34323D
let graphiteBottom = CGColor(srgbRed: 0.106, green: 0.102, blue: 0.129, alpha: 1) // #1B1A21

let loadingFrames = 64 // keep in sync with LOADING_FRAMES in main/tray.ts

// MARK: - Drawing helpers

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

/// A bitmap context of `pixels`² whose coordinate system is `units`² with the origin at the top left.
func makeContext(pixels: Int, units: CGFloat) -> CGContext {
    let context = CGContext(
        data: nil,
        width: pixels,
        height: pixels,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: sRGB,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.translateBy(x: 0, y: CGFloat(pixels))
    context.scaleBy(x: CGFloat(pixels) / units, y: -CGFloat(pixels) / units)
    context.setShouldAntialias(true)
    context.interpolationQuality = .high
    return context
}

func point(_ centre: CGPoint, _ radius: CGFloat, _ degrees: Double) -> CGPoint {
    let radians = degrees * .pi / 180
    return CGPoint(x: centre.x + radius * CGFloat(cos(radians)), y: centre.y + radius * CGFloat(sin(radians)))
}

/// An arc from `start` to `end` degrees (clockwise on screen when `end > start`).
func arc(_ centre: CGPoint, _ radius: CGFloat, from start: Double, to end: Double) -> CGPath {
    let path = CGMutablePath()
    path.addArc(
        center: centre,
        radius: radius,
        startAngle: CGFloat(start * .pi / 180),
        endAngle: CGFloat(end * .pi / 180),
        clockwise: end < start
    )
    return path
}

func write(_ context: CGContext, to relativePath: String) {
    let url = root.appendingPathComponent(relativePath)
    try! FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let bitmap = NSBitmapImageRep(cgImage: context.makeImage()!)
    try! bitmap.representation(using: .png, properties: [:])!.write(to: url)
}

// MARK: - App icon

/// The app icon on a 1024-unit canvas: the standard macOS 824-unit rounded square with a soft shadow.
func drawAppIcon(pixels: Int) -> CGContext {
    let context = makeContext(pixels: pixels, units: 1024)
    let scale = CGFloat(pixels) / 1024
    let body = CGPath(
        roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824),
        cornerWidth: 186,
        cornerHeight: 186,
        transform: nil
    )

    // Shadow offsets and blur are in pixels and are not affected by the transform
    context.saveGState()
    context.setShadow(
        offset: CGSize(width: 0, height: -12 * scale),
        blur: 24 * scale,
        color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0.3)
    )
    context.addPath(body)
    context.setFillColor(graphiteBottom)
    context.fillPath()
    context.restoreGState()

    context.saveGState()
    context.addPath(body)
    context.clip()
    let gradient = CGGradient(colorsSpace: sRGB, colors: [graphiteTop, graphiteBottom] as CFArray, locations: [0, 1])!
    context.drawLinearGradient(gradient, start: CGPoint(x: 512, y: 100), end: CGPoint(x: 512, y: 924), options: [])
    context.restoreGState()

    // The ring has to stay readable in the Finder's list view, so it is heavier at the smallest sizes
    let centre = CGPoint(x: 512, y: 512)
    let radius: CGFloat = 250
    let width: CGFloat = pixels <= 32 ? 116 : (pixels <= 64 ? 98 : 84)
    let gapStart = gapCentre - gapSize / 2 // -75: the end of the orange half
    let gapEnd = gapCentre + gapSize / 2 // -15: the end of the pink half
    let split = gapCentre + 180 // 135: bottom left

    context.setLineWidth(width)
    context.setLineCap(.butt)

    // Pink runs a little past the split and orange is drawn over it, so no background shows in the seam
    context.addPath(arc(centre, radius, from: gapEnd, to: split + 2))
    context.setStrokeColor(pink)
    context.strokePath()
    context.addPath(arc(centre, radius, from: gapStart, to: split - 360))
    context.setStrokeColor(orange)
    context.strokePath()

    // Rounded ends at the gap only
    for (degrees, colour) in [(gapStart, orange), (gapEnd, pink)] {
        let end = point(centre, radius, degrees)
        context.setFillColor(colour)
        context.fillEllipse(in: CGRect(x: end.x - width / 2, y: end.y - width / 2, width: width, height: width))
    }

    return context
}

// MARK: - Menu bar glyphs

enum Badge {
    case none
    case stop(progress: CGFloat)
    case pause
}

/// A 16-point template image (black with alpha; macOS tints it for the menu bar).
func drawMenuBarGlyph(pixels: Int, rotation: Double = 0, badge: Badge = .none) -> CGContext {
    let context = makeContext(pixels: pixels, units: 16)
    let black = CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1)
    let centre = CGPoint(x: 8, y: 8)

    context.setStrokeColor(black)
    context.setFillColor(black)
    context.setLineWidth(1.5)
    context.setLineCap(.round)
    let start = gapCentre + gapSize / 2 + rotation
    context.addPath(arc(centre, 6.25, from: start, to: start + 360 - gapSize))
    context.strokePath()

    switch badge {
    case .none:
        break
    case let .stop(progress):
        guard progress > 0 else { break }
        let side = 4.5 * progress
        let square = CGRect(x: 8 - side / 2, y: 8 - side / 2, width: side, height: side)
        context.addPath(CGPath(roundedRect: square, cornerWidth: progress, cornerHeight: progress, transform: nil))
        context.fillPath()
    case .pause:
        for x in [5.9, 8.6] as [CGFloat] {
            let bar = CGRect(x: x, y: 5.5, width: 1.5, height: 5)
            context.addPath(CGPath(roundedRect: bar, cornerWidth: 0.5, cornerHeight: 0.5, transform: nil))
            context.fillPath()
        }
    }

    return context
}

func easeInOut(_ t: Double) -> Double {
    t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2
}

func easeOut(_ t: Double) -> Double {
    1 - pow(1 - t, 3)
}

// MARK: - Output

// App icon
let iconset = FileManager.default.temporaryDirectory.appendingPathComponent("rekap-\(UUID().uuidString).iconset")
try! FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let name = scale == 1 ? "icon_\(points)x\(points).png" : "icon_\(points)x\(points)@2x.png"
        let bitmap = NSBitmapImageRep(cgImage: drawAppIcon(pixels: points * scale).makeImage()!)
        try! bitmap.representation(using: .png, properties: [:])!.write(to: iconset.appendingPathComponent(name))
    }
}
let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["-c", "icns", iconset.path, "-o", root.appendingPathComponent("build/icon.icns").path]
try! iconutil.run()
iconutil.waitUntilExit()
try? FileManager.default.removeItem(at: iconset)
guard iconutil.terminationStatus == 0 else {
    fatalError("iconutil failed")
}

write(drawAppIcon(pixels: 512), to: "renderer/assets/rekap-icon.png")

// Menu bar
for (scale, suffix) in [(1, ""), (2, "@2x")] {
    let pixels = 16 * scale
    write(drawMenuBarGlyph(pixels: pixels), to: "static/menubarDefaultTemplate\(suffix).png")
    write(drawMenuBarGlyph(pixels: pixels, badge: .pause), to: "static/pauseTemplate\(suffix).png")

    // Idle to recording: the ring makes one turn, then the stop square grows in. The last frame
    // stays in the menu bar for as long as the recording runs.
    let spinFrames = 44
    let badgeStart = 40
    for frame in 0..<loadingFrames {
        let spin = easeInOut(min(1, Double(frame) / Double(spinFrames - 1)))
        let grow = frame < badgeStart ? 0 : easeOut(Double(frame - badgeStart + 1) / Double(loadingFrames - badgeStart))
        let name = String(format: "loading_%05dTemplate\(suffix).png", frame)
        write(
            drawMenuBarGlyph(pixels: pixels, rotation: spin * 360, badge: .stop(progress: CGFloat(grow))),
            to: "static/menubar-loading/\(name)"
        )
    }
}

print("Icons written.")
