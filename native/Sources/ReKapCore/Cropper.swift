// The cropper: the area of a display that is going to be recorded, and what dragging, typing a
// size or picking an aspect ratio does to it. Positions are in points from the top left corner
// of the display. The app draws it and feeds it the pointer (ReKapApp/Cropper.swift).
import Foundation

public struct CropperModel {
  public static let minimumWidth = 20.0
  public static let minimumHeight = 20.0
  public static let ratios = [[16, 9], [5, 4], [5, 3], [4, 3], [3, 2], [1, 1]]

  /// The sides a resize handle moves
  public struct Handle: Equatable, Sendable {
    public var top = false
    public var bottom = false
    public var left = false
    public var right = false

    public init(top: Bool = false, bottom: Bool = false, left: Bool = false, right: Bool = false) {
      self.top = top
      self.bottom = bottom
      self.left = left
      self.right = right
    }

    /// The eight handles; with a locked ratio only the corners
    public static func all(cornersOnly: Bool) -> [Handle] {
      (0..<8).map { Handle(top: $0 % 3 == 0, bottom: $0 % 3 == 1, left: $0 / 3 == 0, right: $0 / 3 == 1) }.filter { !cornersOnly || $0.isCorner }
    }

    public var isCorner: Bool { (top || bottom) && (left || right) }
  }

  public struct Rect: Equatable, Sendable {
    public var x, y, width, height: Double
    public init(x: Double, y: Double, width: Double, height: Double) {
      self.x = x
      self.y = y
      self.width = width
      self.height = height
    }
  }

  /// What ending a drag asks of the app
  public enum DragEnd: Equatable, Sendable {
    /// Nothing was being dragged
    case nothing
    /// A click outside of the selection: the cropper closes
    case close
    /// The selection changed and is to be remembered
    case changed
  }

  public let screenWidth: Double
  public let screenHeight: Double

  public private(set) var x: Double
  public private(set) var y: Double
  public private(set) var width = 0.0
  public private(set) var height = 0.0
  public private(set) var ratio = [4, 3]
  public var isRatioLocked = false
  /// While Option is held
  public var resizesFromCenter = false

  public private(set) var isPicking = false
  public private(set) var isResizing = false
  public private(set) var isMoving = false
  public private(set) var isFullscreen = false
  /// The application whose window was selected, until the selection changes
  public private(set) var selectedApp = ""
  public private(set) var handle: Handle?

  private var original = Rect(x: 0, y: 0, width: 0, height: 0)
  private var pickOrigin = (x: 0.0, y: 0.0)
  private var offset = (x: 0.0, y: 0.0)
  private var beforeFullscreen: Rect?

  /// `saved`: the selection that was made on this display last time
  public init(screenWidth: Double, screenHeight: Double, saved: Rect? = nil, ratio: [Int]? = nil) {
    self.screenWidth = screenWidth
    self.screenHeight = screenHeight
    x = saved?.x ?? screenWidth / 2
    y = saved?.y ?? screenHeight / 2
    width = saved?.width ?? 0
    height = saved?.height ?? 0
    if let ratio, ratio.count == 2, ratio.allSatisfy({ $0 > 0 }) { self.ratio = ratio }
  }

  public var selection: Rect { Rect(x: x, y: y, width: width, height: height) }
  public var hasSelection: Bool { width > 0 && height > 0 }
  public var isDragging: Bool { isPicking || isResizing || isMoving }
  /// The handles are away while the selection is moved and when it is the whole display
  public var showsHandles: Bool { !isMoving && !isFullscreen }

  /// The aspect ratio with small terms that is nearest to a size: 649 x 360 is 9:5
  public static func nearestRatio(_ width: Double, _ height: Double, limit: Int = 16) -> [Int] {
    let isRotated = width > height
    let target = isRotated ? height / width : width / height
    var best = [1, 1]
    var value = 1.0

    for i in 1...limit {
      for j in 1...limit where abs(Double(j) / Double(i) - target) < abs(value - target) {
        value = Double(j) / Double(i)
        best = [j, i]
      }
    }

    return isRotated ? [best[1], best[0]] : best
  }

  // MARK: Changes

  /// A size at the position of the selection, moved as far as it takes to stay on the display
  private func fitted(_ size: (width: Double, height: Double)) -> Rect {
    Rect(x: max(0, min(x, screenWidth - size.width)), y: max(0, min(y, screenHeight - size.height)), width: size.width, height: size.height)
  }

  private mutating func apply(_ rect: Rect, ignoringLock: Bool = false) {
    (x, y, width, height) = (rect.x, rect.y, rect.width, rect.height)
    updateRatio(ignoringLock: ignoringLock)
  }

  /// A free selection has the ratio of its size
  private mutating func updateRatio(ignoringLock: Bool = false) {
    if (!isRatioLocked || ignoringLock), width > 0 || height > 0 { ratio = CropperModel.nearestRatio(width, height) }
  }

  private mutating func unselectApp() { selectedApp = "" }

  /// The display stopped being the one the pointer works on: its selection is gone
  public mutating func deactivate() {
    (x, y, width, height) = (0, 0, 0, 0)
    isFullscreen = false
    beforeFullscreen = nil
    isPicking = false
    isResizing = false
    isMoving = false
    handle = nil
    unselectApp()
  }

  /// A selection for when there is none (the size fields are shown): `defaultSize` where the last one was
  public mutating func ensureSize(_ defaultWidth: Double, _ defaultHeight: Double) {
    if width == 0 { width = defaultWidth }
    if height == 0 { height = defaultHeight }
  }

  /// Picks one of the ratios: the width stays, the height follows, and the ratio is locked
  public mutating func setRatio(_ ratio: [Int]) {
    guard ratio.count == 2, ratio.allSatisfy({ $0 > 0 }) else { return }
    unselectApp()
    let (w, h) = (Double(ratio[0]), Double(ratio[1]))
    let computed = (width * h / w).rounded(.up)
    var target = (width: width, height: max(CropperModel.minimumHeight, min(screenHeight, computed)))
    if target.height != computed { target.width = (target.height * w / h).rounded(.up) }

    self.ratio = ratio
    let rect = fitted(target)
    (x, y, width, height) = (rect.x, rect.y, rect.width, rect.height)
    isRatioLocked = true
  }

  public mutating func swapDimensions() {
    unselectApp()
    var target = (width: height, height: min(width, screenHeight))
    if target.height != width { target.width = (target.height * Double(ratio[1]) / Double(ratio[0])).rounded(.up) }

    ratio = [ratio[1], ratio[0]]
    let rect = fitted(target)
    (x, y, width, height) = (rect.x, rect.y, rect.width, rect.height)
  }

  /// The window of an application, cut to the display
  public mutating func selectApp(_ name: String, frame: Rect) {
    let left = max(0, frame.x)
    let top = max(0, frame.y)
    selectedApp = name
    isFullscreen = false
    apply(
      Rect(x: left, y: top, width: max(0, min(screenWidth, frame.x + frame.width) - left), height: max(0, min(screenHeight, frame.y + frame.height) - top)),
      ignoringLock: true)
  }

  public mutating func enterFullscreen() {
    guard !isFullscreen else { return }
    unselectApp()
    beforeFullscreen = selection
    isFullscreen = true
    (x, y, width, height) = (0, 0, screenWidth, screenHeight)
  }

  public mutating func exitFullscreen() {
    guard isFullscreen else { return }
    isFullscreen = false
    if let before = beforeFullscreen { (x, y, width, height) = (before.x, before.y, before.width, before.height) }
    beforeFullscreen = nil
  }

  /// What was typed in a size field. Returns whether it was taken as typed: not when it is no
  /// number, or one the display or the ratio does not allow.
  @discardableResult
  public mutating func setWidth(_ text: String) -> Bool { setDimension(text, isWidth: true) }

  @discardableResult
  public mutating func setHeight(_ text: String) -> Bool { setDimension(text, isWidth: false) }

  private mutating func setDimension(_ text: String, isWidth: Bool) -> Bool {
    guard !text.isEmpty, text.allSatisfy({ $0.isASCII && $0.isNumber }), let typed = Double(text) else { return false }
    let (w, h) = (Double(ratio[0]), Double(ratio[1]))
    var isAsTyped = true
    var target = (width: 0.0, height: 0.0)

    if isWidth {
      target.width = max(CropperModel.minimumWidth, min(screenWidth, typed))
      isAsTyped = target.width == typed

      if isRatioLocked {
        let computed = (target.width * h / w).rounded(.up)
        target.height = max(CropperModel.minimumHeight, min(screenHeight, computed))
        if target.height != computed {
          isAsTyped = false
          target.width = (target.height * w / h).rounded(.up)
        }
      } else {
        target.height = height > 0 ? height : CropperModel.minimumHeight
      }
    } else {
      target.height = max(CropperModel.minimumHeight, min(screenHeight, typed))
      isAsTyped = target.height == typed

      if isRatioLocked {
        let computed = (target.height * w / h).rounded(.up)
        target.width = max(CropperModel.minimumWidth, min(screenWidth, computed))
        if target.width != computed {
          isAsTyped = false
          target.height = (target.width * h / w).rounded(.up)
        }
      } else {
        target.width = width > 0 ? width : CropperModel.minimumWidth
      }
    }

    unselectApp()
    isFullscreen = false
    apply(fitted(target))
    return isAsTyped
  }

  // MARK: Dragging

  private func clamped(_ px: Double, _ py: Double) -> (x: Double, y: Double) {
    (max(0, min(screenWidth, px)), max(0, min(screenHeight, py)))
  }

  /// The pointer went down outside of the selection: a new one starts there once it moves
  public mutating func startPicking(x px: Double, y py: Double) {
    unselectApp()
    isPicking = true
    pickOrigin = (px, py)
  }

  public mutating func startResizing(_ handle: Handle) {
    guard !isFullscreen else { return }
    unselectApp()
    original = selection
    self.handle = handle
    isResizing = true
  }

  /// The pointer went down inside of the selection
  public mutating func startMoving(x px: Double, y py: Double) {
    guard !isFullscreen else { return }
    unselectApp()
    isMoving = true
    offset = (px, py)
  }

  /// The pointer moved during a drag
  public mutating func drag(x px: Double, y py: Double) {
    if isPicking {
      pick(px, py)
    } else if isResizing {
      resize(px, py)
    } else if isMoving {
      move(px, py)
    }
  }

  /// The pointer went up
  public mutating func endDrag() -> DragEnd {
    if isMoving {
      isMoving = false
      updateRatio()
      return .changed
    }

    if isResizing {
      isResizing = false
      isPicking = false
      handle = nil
      let size = (
        width: min(screenWidth, max(CropperModel.minimumWidth, width)), height: min(screenHeight, max(CropperModel.minimumHeight, height))
      )
      apply(fitted(size))
      return .changed
    }

    if isPicking {
      isPicking = false
      return .close
    }

    return .nothing
  }

  private mutating func pick(_ px: Double, _ py: Double) {
    let point = clamped(px, py)
    let newWidth = abs(pickOrigin.x - point.x)
    let newHeight = abs(pickOrigin.y - point.y)
    guard newWidth > 0 || newHeight > 0 else { return }

    // From here on it is the corner of a selection that is being dragged
    let isTop = point.y < pickOrigin.y
    let isLeft = point.x < pickOrigin.x
    (x, y, width, height) = (min(point.x, pickOrigin.x), min(point.y, pickOrigin.y), newWidth, newHeight)
    isFullscreen = false
    beforeFullscreen = nil
    isPicking = false
    isResizing = true
    handle = Handle(top: isTop, bottom: !isTop, left: isLeft, right: !isLeft)
    original = selection
    updateRatio()
  }

  private mutating func move(_ px: Double, _ py: Double) {
    let newY = y + py - offset.y
    let newX = x + px - offset.x
    if newY + height <= screenHeight, newY >= 0 { y = newY }
    if newX + width <= screenWidth, newX >= 0 { x = newX }
    offset = (px, py)
  }

  /// The sides of the handle follow the pointer; with a locked ratio the other dimension follows
  /// the one that changed most, and neither leaves the display. A side that is not dragged has no
  /// new value (`nan`, which fails every comparison, as the checks below rely on).
  private mutating func resize(_ px: Double, _ py: Double) {
    let point = clamped(px, py)
    guard var current = handle else { return }
    let (top, bottom, left, right) = (current.top, current.bottom, current.left, current.right)
    let (r0, r1) = (Double(ratio[0]), Double(ratio[1]))
    var newX = Double.nan
    var newY = Double.nan
    var newWidth = Double.nan
    var newHeight = Double.nan

    if top {
      newY = point.y
      newHeight = height + y - point.y
      if resizesFromCenter {
        newHeight = min(2 * (screenHeight - y) - height, newHeight + y - point.y)
        newY = y - (newHeight - height) / 2
      }
    } else if bottom {
      newHeight = point.y - y
      newY = y
      if resizesFromCenter {
        newY = max(0, y + height - newHeight)
        newHeight = height + 2 * (y - newY)
      }
    }

    if newHeight < 0, !isRatioLocked {
      newY += newHeight
      newHeight = -newHeight
      current.bottom = !bottom
      current.top = !top
    }

    if left {
      newX = point.x
      newWidth = width + x - point.x
      if resizesFromCenter {
        newWidth = min(2 * (screenWidth - x) - width, newWidth + x - point.x)
        newX = x - (newWidth - width) / 2
      }
    } else if right {
      newWidth = point.x - x
      newX = x
      if resizesFromCenter {
        newX = max(0, x + width - newWidth)
        newWidth = width + 2 * (x - newX)
      }
    }

    if newWidth < 0, !isRatioLocked {
      newX += newWidth
      newWidth = -newWidth
      current.left = !left
      current.right = !right
    }

    if isRatioLocked {
      if newWidth < 0, newHeight < 0 { current = Handle(top: !top, bottom: !bottom, left: !left, right: !right) }

      if (newWidth - original.width) * r1 > (newHeight - original.height) * r0 {
        var lockedHeight = (newWidth * r1 / r0).rounded(.up)

        if resizesFromCenter {
          newY += (newHeight - lockedHeight) / 2
          if newY < 0 || newY + lockedHeight > screenHeight {
            if newY < 0 {
              lockedHeight += newY * 2
              newY = 0
            } else {
              lockedHeight -= (lockedHeight - (screenHeight - newY)) * 2
              newY = screenHeight - lockedHeight
            }

            let lockedWidth = (lockedHeight * r0 / r1).rounded(.up)
            newX += (newWidth - lockedWidth) / 2
            newWidth = lockedWidth
          }
        } else if top {
          newY += newHeight - lockedHeight
          if newY < 0 {
            lockedHeight += newY
            let lockedWidth = (lockedHeight * r0 / r1).rounded(.up)
            newY = 0
            if left { newX += newWidth - lockedWidth }
            newWidth = lockedWidth
          }
        } else if newY + lockedHeight > screenHeight {
          lockedHeight = screenHeight - newY
          let lockedWidth = (lockedHeight * r0 / r1).rounded(.up)
          if left { newX += newWidth - lockedWidth }
          newWidth = lockedWidth
        }

        newHeight = lockedHeight
      } else {
        var lockedWidth = (newHeight * r0 / r1).rounded(.up)

        if resizesFromCenter {
          newX += (newWidth - lockedWidth) / 2
          if newX < 0 || newX + lockedWidth > screenWidth {
            if newX < 0 {
              lockedWidth += newX * 2
              newX = 0
            } else {
              lockedWidth -= (lockedWidth - (screenWidth - newX)) * 2
              newX = screenWidth - lockedWidth
            }

            let lockedHeight = (lockedWidth * r1 / r0).rounded(.up)
            newY += (newHeight - lockedHeight) / 2
            newHeight = lockedHeight
          }
        } else if left {
          newX += newWidth - lockedWidth
          if newX < 0 {
            lockedWidth += newX
            let lockedHeight = (lockedWidth * r1 / r0).rounded(.up)
            newX = 0
            if top { newY += newHeight - lockedHeight }
            newHeight = lockedHeight
          }
        } else if newX + lockedWidth > screenWidth {
          lockedWidth = screenWidth - newX
          let lockedHeight = (lockedWidth * r1 / r0).rounded(.up)
          if top { newY += newHeight - lockedHeight }
          newHeight = lockedHeight
        }

        newWidth = lockedWidth
      }
    }

    handle = current
    if !newX.isNaN { x = newX }
    if !newY.isNaN { y = newY }
    if !newWidth.isNaN { width = newWidth }
    if !newHeight.isNaN { height = newHeight }
    updateRatio()
  }
}

/// Where the bar with the record button is on a display, and where it can be dragged to
public struct ActionBarModel {
  public static let width = 464.0
  public static let height = 64.0

  public let screenWidth: Double
  public let screenHeight: Double
  public private(set) var x: Double
  public private(set) var y: Double
  public private(set) var isMoving = false
  private var offset = (x: 0.0, y: 0.0)

  /// `saved`: where it was left, when that is still on the display
  public init(screenWidth: Double, screenHeight: Double, saved: (x: Double, y: Double)? = nil) {
    self.screenWidth = screenWidth
    self.screenHeight = screenHeight
    x = (screenWidth - ActionBarModel.width) / 2
    y = (screenHeight * 0.8).rounded(.up)

    if let saved, saved.x > 0, saved.y > 0, saved.x + ActionBarModel.width <= screenWidth, saved.y + ActionBarModel.height <= screenHeight {
      (x, y) = (saved.x, saved.y)
    }
  }

  public mutating func startMoving(x px: Double, y py: Double) {
    isMoving = true
    offset = (px, py)
  }

  public mutating func drag(x px: Double, y py: Double) {
    guard isMoving else { return }
    let newY = y + py - offset.y
    let newX = x + px - offset.x
    if newY + ActionBarModel.height <= screenHeight, newY >= 0 { y = newY }
    if newX + ActionBarModel.width <= screenWidth, newX >= 0 { x = newX }
    offset = (px, py)
  }

  /// Returns whether it was being moved
  public mutating func endDrag() -> Bool {
    defer { isMoving = false }
    return isMoving
  }
}
