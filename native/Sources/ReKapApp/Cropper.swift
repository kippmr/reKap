// The cropper: a window over each display that dims it, with the area that is going to be
// recorded cut out, and the bar with the record button. What the pointer and the bar do to the
// selection is decided by `CropperModel` (ReKapCore); this draws it.
import AppKit
import QuartzCore
import ReKapCore

@MainActor
final class CropperOverlay: NSObject, NSWindowDelegate, NSTextFieldDelegate {
  let displayId: UInt32
  let window: KeyWindow
  private let view: CropperView
  private let barView = ActionBarView()

  private(set) var model: CropperModel
  private(set) var bar: ActionBarModel
  private(set) var isActive: Bool
  private(set) var isAdvanced = false
  private(set) var willRecord = false
  private(set) var isRecording = false
  /// The ratio lock as it was before Shift was held
  private var lockBeforeShift: Bool?
  private var sizeTimer: Timer?
  var onClose: (() -> Void)?

  init(screen: NSScreen, isActive: Bool) {
    displayId = Screens.id(screen)
    self.isActive = isActive
    let width = Double(screen.frame.width)
    let height = Double(screen.frame.height)

    // The area that was selected last time, on the display it was selected on, and where the bar was left then
    var saved: CropperModel.Rect?
    var ratio: [Int]?
    var barPosition: (x: Double, y: Double)?
    var isLocked = false

    if isActive, let cropper = Settings.values["cropper"] as? [String: Any], (cropper["displayId"] as? NSNumber)?.uint32Value == displayId {
      if let w = number(cropper["width"]), let h = number(cropper["height"]), w > 0, h > 0 {
        saved = CropperModel.Rect(x: number(cropper["x"]) ?? 0, y: number(cropper["y"]) ?? 0, width: min(w, width), height: min(h, height))
      }
      ratio = (cropper["ratio"] as? [NSNumber])?.map(\.intValue)
      let actionBar = Settings.values["actionBar"] as? [String: Any] ?? [:]
      if let x = number(actionBar["x"]), let y = number(actionBar["y"]) { barPosition = (x, y) }
      isLocked = actionBar["ratioLocked"] as? Bool ?? false
    }

    model = CropperModel(screenWidth: width, screenHeight: height, saved: saved, ratio: ratio)
    model.isRatioLocked = isLocked
    bar = ActionBarModel(screenWidth: width, screenHeight: height, saved: barPosition)
    if !isActive { model.deactivate() }

    window = KeyWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = false
    window.isMovable = false
    window.isReleasedWhenClosed = false
    // Above everything, the menu bar and the Dock included
    window.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.screenSaverWindow)) + 1)
    window.setFrame(screen.frame, display: false)

    view = CropperView(frame: NSRect(origin: .zero, size: screen.frame.size))
    super.init()

    view.overlay = self
    barView.overlay = self
    barView.build()
    view.addSubview(barView)
    window.contentView = view
    window.delegate = self
    window.initialFirstResponder = view
    refresh()
  }

  func close() {
    sizeTimer?.invalidate()
    window.delegate = nil
    window.orderOut(nil)
    window.close()
  }

  // MARK: State

  private var isBarHidden: Bool { !isActive || model.isDragging || willRecord || isRecording }

  /// Draws the state. `animated`: the selection glides to its place (a ratio was picked, a size
  /// typed); never while it follows the pointer.
  func refresh(animated: Bool = false) {
    view.draw(model, showsHandles: isActive && !willRecord && !isRecording && model.showsHandles && model.hasSelection, isRecording: isRecording, animated: animated)
    barView.frame = NSRect(x: bar.x, y: bar.y, width: ActionBarModel.width, height: ActionBarModel.height)
    barView.animator().alphaValue = isBarHidden ? 0 : 1
    barView.isHidden = isRecording
    barView.sync(model, isAdvanced: isAdvanced)
    window.invalidateCursorRects(for: view)
  }

  private func save() {
    let selection = model.selection
    try? Settings.set(
      "cropper",
      ["x": selection.x, "y": selection.y, "width": selection.width, "height": selection.height, "ratio": model.ratio, "displayId": displayId] as [String: Any])
    saveBar()
  }

  private func saveBar() {
    try? Settings.set("actionBar", ["x": bar.x, "y": bar.y, "ratioLocked": model.isRatioLocked, "advanced": isAdvanced] as [String: Any])
  }

  func setActive(_ active: Bool) {
    guard active != isActive, !willRecord, !isRecording else { return }
    isActive = active
    if !active { model.deactivate() }
    refresh()
  }

  /// A recording of the selection started: what is left is a faint frame around it
  func setRecording() {
    isRecording = true
    refresh()
  }

  func selectApp(_ name: String, frame: CropperModel.Rect) {
    isActive = true
    model.selectApp(name, frame: frame)
    save()
    refresh()
  }

  // MARK: The pointer

  func pointerDown(at point: NSPoint, on handle: CropperModel.Handle?) {
    guard !willRecord, !isRecording else { return }
    commitSizeFields()
    window.makeFirstResponder(view)

    if let handle {
      model.startResizing(handle)
    } else if model.hasSelection, model.isActiveSelection(contains: point) {
      model.startMoving(x: point.x, y: point.y)
    } else {
      model.startPicking(x: point.x, y: point.y)
    }

    refresh()
  }

  func pointerDragged(to point: NSPoint) {
    if bar.isMoving {
      bar.drag(x: point.x, y: point.y)
      barView.setFrameOrigin(NSPoint(x: bar.x, y: bar.y))
      return
    }

    guard model.isDragging else { return }
    model.drag(x: point.x, y: point.y)
    view.pointer = point
    refresh()
  }

  func pointerUp() {
    if bar.endDrag() {
      saveBar()
      refresh()
      return
    }

    switch model.endDrag() {
    case .close: Windows.closeCropper()
    case .changed:
      save()
      refresh()
    case .nothing: break
    }
  }

  func startMovingBar(at point: NSPoint) {
    commitSizeFields()
    bar.startMoving(x: point.x, y: point.y)
  }

  // MARK: The keyboard

  func escape() {
    // The window stays as the frame of the recording once the record button was clicked
    if !willRecord, !isRecording { Windows.closeCropper() }
  }

  func modifiersChanged(_ flags: NSEvent.ModifierFlags) {
    model.resizesFromCenter = flags.contains(.option)
    // Shift in a size field is for selecting text
    let isEditing = window.firstResponder is NSTextView

    if flags.contains(.shift), !isEditing {
      if lockBeforeShift == nil {
        lockBeforeShift = model.isRatioLocked
        model.isRatioLocked = true
        refresh()
      }
    } else if let before = lockBeforeShift, !flags.contains(.shift) {
      lockBeforeShift = nil
      model.isRatioLocked = before
      refresh()
    }
  }

  // MARK: The bar

  func toggleAdvanced() {
    guard !model.isFullscreen else { return }
    isAdvanced.toggle()

    if isAdvanced {
      // The size fields need a selection to show: a fifth of the display wide, 4:3
      let width = (model.screenWidth * 0.2).rounded()
      model.ensureSize(width, (width * 0.75).rounded())
      save()
    } else {
      saveBar()
    }

    refresh(animated: true)
  }

  func toggleRatioLock() {
    model.isRatioLocked.toggle()
    lockBeforeShift = nil
    saveBar()
    refresh()
  }

  func setRatio(_ ratio: [Int]) {
    model.setRatio(ratio)
    save()
    refresh(animated: true)
  }

  func swapDimensions() {
    model.swapDimensions()
    save()
    refresh(animated: true)
  }

  func toggleFullscreen() {
    if model.isFullscreen { model.exitFullscreen() } else { model.enterFullscreen() }
    refresh(animated: true)
  }

  func record() {
    guard model.hasSelection, !willRecord, !isRecording else { return }
    commitSizeFields()
    willRecord = true
    refresh()
    let selection = model.selection

    Task { @MainActor in
      await Recorder.start([
        "cropperBounds": ["x": selection.x, "y": selection.y, "width": selection.width, "height": selection.height],
        "screenBounds": ["width": model.screenWidth, "height": model.screenHeight], "displayId": displayId,
      ])
    }
  }

  func popUp(_ menu: NSMenu, below control: NSView) {
    Debug.willPopUp(menu)
    menu.popUp(positioning: nil, at: NSPoint(x: 0, y: control.bounds.maxY + 6), in: control)
  }

  func showRatioMenu(below control: NSView) {
    let current = model.ratio
    let isCustom = !CropperModel.ratios.contains(current)
    var template: [[String: Any]] = CropperModel.ratios.map { ratio in
      ["label": "\(ratio[0]):\(ratio[1])", "type": "radio", "checked": ratio == current, "clickId": "\(ratio[0]):\(ratio[1])"]
    }
    template.append(
      isCustom
        ? ["label": "Custom \(current[0]):\(current[1])", "type": "radio", "checked": true] : ["label": "Custom", "type": "radio", "checked": false, "enabled": false])

    popUp(
      Menus.build(template) { [weak self] id, _ in
        let parts = id.split(separator: ":").compactMap { Int($0) }
        if parts.count == 2 { self?.setRatio(parts) }
      }, below: control)
  }

  func showAppsMenu(below control: NSView) {
    Task { @MainActor in popUp(await Windows.appsMenu(selected: model.selectedApp), below: control) }
  }

  func showCogMenu(below control: NSView) {
    Task { @MainActor in popUp(await Menus.cog(), below: control) }
  }

  // MARK: The size fields

  /// A size is applied half a second after the last key, at once with Return, and when the field is left
  func controlTextDidChange(_ notification: Notification) {
    guard let field = notification.object as? NSTextField else { return }
    sizeTimer?.invalidate()
    sizeTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.applySize(of: field, isFinal: false) }
    }
  }

  func controlTextDidEndEditing(_ notification: Notification) {
    if let field = notification.object as? NSTextField { applySize(of: field, isFinal: true) }
  }

  func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
    guard let field = control as? NSTextField else { return false }

    switch selector {
    case #selector(NSResponder.insertNewline(_:)):
      applySize(of: field, isFinal: true)
      return true
    case #selector(NSResponder.cancelOperation(_:)):
      escape()
      return true
    // The arrows count, by ten with Shift
    case #selector(NSResponder.moveUp(_:)), #selector(NSResponder.moveDown(_:)), #selector(NSResponder.moveUpAndModifySelection(_:)),
      #selector(NSResponder.moveDownAndModifySelection(_:)):
      guard let value = Int(field.stringValue) else { return true }
      let isUp = selector == #selector(NSResponder.moveUp(_:)) || selector == #selector(NSResponder.moveUpAndModifySelection(_:))
      let step = selector == #selector(NSResponder.moveUp(_:)) || selector == #selector(NSResponder.moveDown(_:)) ? 1 : 10
      let isWidth = field === barView.widthField
      let limits = isWidth ? (CropperModel.minimumWidth, model.screenWidth) : (CropperModel.minimumHeight, model.screenHeight)
      field.stringValue = String(isUp ? min(value + step, Int(limits.1)) : max(value - step, Int(limits.0)))
      applySize(of: field, isFinal: true)
      return true
    default:
      return false
    }
  }

  private func applySize(of field: NSTextField, isFinal: Bool) {
    sizeTimer?.invalidate()
    sizeTimer = nil
    let text = field.stringValue
    // An empty field is someone still typing
    if text.isEmpty, !isFinal { return }
    let isWidth = field === barView.widthField
    let current = isWidth ? model.selection.width : model.selection.height
    if Double(text) == current { return }

    let wasTaken = isWidth ? model.setWidth(text) : model.setHeight(text)
    if !wasTaken { barView.shake(field) }
    save()
    barView.sync(model, isAdvanced: isAdvanced, force: true)
    refresh(animated: true)
  }

  private func commitSizeFields() {
    guard sizeTimer != nil, let editor = window.firstResponder as? NSTextView, let field = editor.delegate as? NSTextField else { return }
    applySize(of: field, isFinal: true)
  }

  // MARK: The window

  func windowDidBecomeKey(_ notification: Notification) {
    setActive(true)
  }

  func windowDidResignKey(_ notification: Notification) {
    if !Windows.isSelectingApp { setActive(false) }
  }

  // MARK: For the checks (the debug channel)

  var debugState: [String: Any] {
    let selection = model.selection
    return [
      "displayId": displayId, "number": window.windowNumber, "active": isActive,
      "selection": [selection.x, selection.y, selection.width, selection.height], "ratio": model.ratio, "locked": model.isRatioLocked,
      "fullscreen": model.isFullscreen, "app": model.selectedApp, "advanced": isAdvanced, "bar": [bar.x, bar.y], "barHidden": isBarHidden,
      "fields": [barView.widthField.stringValue, barView.heightField.stringValue], "ratioTitle": barView.ratioButton.title,
      "handles": view.visibleHandles, "screen": [model.screenWidth, model.screenHeight], "recording": isRecording, "willRecord": willRecord,
    ]
  }

  /// Sends the window the events of a click or a drag, as the system would
  func debugDrag(_ points: [NSPoint]) {
    guard let first = points.first, let last = points.last else { return }
    let event = { (type: NSEvent.EventType, point: NSPoint) -> NSEvent? in
      NSEvent.mouseEvent(
        with: type, location: NSPoint(x: point.x, y: self.window.frame.height - point.y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: self.window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
    }

    if let down = event(.leftMouseDown, first) { window.sendEvent(down) }
    for point in points.dropFirst() {
      if let drag = event(.leftMouseDragged, point) { window.sendEvent(drag) }
    }
    if let up = event(.leftMouseUp, last) { window.sendEvent(up) }
  }

  func debugRightClick(at point: NSPoint) {
    let event = NSEvent.mouseEvent(
      with: .rightMouseDown, location: NSPoint(x: point.x, y: window.frame.height - point.y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
    if let event { window.sendEvent(event) }
  }

  func debugPress(_ name: String, _ value: String?) -> Bool {
    switch name {
    case "crop", "back": toggleAdvanced()
    case "lock": toggleRatioLock()
    case "swap": swapDimensions()
    case "fullscreen": toggleFullscreen()
    case "record": barView.recordButton.performClick()
    case "ratio": setRatio((value ?? "").split(separator: ":").compactMap { Int($0) })
    case "ratioMenu": showRatioMenu(below: barView.ratioButton)
    case "cog": showCogMenu(below: barView.ratioButton)
    case "escape": escape()
    case "appearance": window.appearance = NSAppearance(named: value == "dark" ? .darkAqua : .aqua)
    case "shift": modifiersChanged(value == "up" ? [] : .shift)
    case "option": modifiersChanged(value == "up" ? [] : .option)
    case "width", "height":
      let field = name == "width" ? barView.widthField : barView.heightField
      field.stringValue = value ?? ""
      applySize(of: field, isFinal: true)
    default: return false
    }

    return true
  }
}

extension CropperModel {
  fileprivate func isActiveSelection(contains point: NSPoint) -> Bool {
    point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height
  }
}

// MARK: - The overlay

/// The dimmed display with the selection cut out. Everything is a layer that is only moved or
/// resized, so following the pointer redraws nothing.
@MainActor
final class CropperView: NSView {
  weak var overlay: CropperOverlay?
  /// Where the size is shown while resizing
  var pointer = NSPoint.zero

  private let dims = (0..<4).map { _ in CALayer() }
  private let outline = CALayer()
  private let dashes = CAShapeLayer()
  private let sizeLabel = CATextLayer()
  private var handles: [(handle: CropperModel.Handle, layer: CALayer)] = []
  private var selection = NSRect.zero
  private var isRecording = false
  private var isResizing = false
  private var isMoving = false
  private var currentHandle: CropperModel.Handle?

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    guard let layer else { return }

    for dim in dims {
      dim.backgroundColor = NSColor.black.cgColor
      dim.opacity = 0.5
      dim.anchorPoint = .zero
      layer.addSublayer(dim)
    }

    // A white line with black dashes on it reads on any background. It is outside of the
    // selection: what is recorded has none of it.
    outline.borderColor = NSColor.white.cgColor
    outline.borderWidth = 1
    layer.addSublayer(outline)
    dashes.fillColor = nil
    dashes.strokeColor = NSColor.black.cgColor
    dashes.lineWidth = 1
    dashes.lineDashPattern = [3, 3]
    layer.addSublayer(dashes)

    for handle in CropperModel.Handle.all(cornersOnly: false) {
      let dot = CALayer()
      dot.bounds = CGRect(x: 0, y: 0, width: 8, height: 8)
      dot.cornerRadius = 4
      dot.backgroundColor = NSColor.white.cgColor
      dot.borderColor = NSColor.gray.cgColor
      dot.borderWidth = 1
      layer.addSublayer(dot)
      handles.append((handle, dot))
    }

    sizeLabel.fontSize = 10
    sizeLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 10, weight: .medium)
    sizeLabel.foregroundColor = NSColor.black.cgColor
    sizeLabel.shadowColor = NSColor.white.cgColor
    sizeLabel.shadowOffset = CGSize(width: 1, height: 1)
    sizeLabel.shadowRadius = 0
    sizeLabel.shadowOpacity = 1
    sizeLabel.contentsScale = 2
    sizeLabel.isHidden = true
    layer.addSublayer(sizeLabel)
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    sizeLabel.contentsScale = window?.backingScaleFactor ?? 2
  }

  var visibleHandles: Int { handles.filter { !$0.layer.isHidden }.count }

  func draw(_ model: CropperModel, showsHandles: Bool, isRecording: Bool, animated: Bool) {
    let rect = model.selection
    let (x, y, width, height) = (rect.x, rect.y, max(0, rect.width), max(0, rect.height))
    selection = NSRect(x: x, y: y, width: width, height: height)
    self.isRecording = isRecording
    isResizing = model.isResizing
    isMoving = model.isMoving
    currentHandle = model.handle

    CATransaction.begin()
    CATransaction.setDisableActions(!animated)
    CATransaction.setAnimationDuration(0.2)
    CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeOut))

    // Above, below, left and right of the selection
    dims[0].frame = CGRect(x: 0, y: 0, width: bounds.width, height: max(0, y))
    dims[1].frame = CGRect(x: 0, y: y + height, width: bounds.width, height: max(0, bounds.height - y - height))
    dims[2].frame = CGRect(x: 0, y: y, width: max(0, x), height: height)
    dims[3].frame = CGRect(x: x + width, y: y, width: max(0, bounds.width - x - width), height: height)

    let hasSelection = width + height > 0
    outline.isHidden = !hasSelection
    dashes.isHidden = !hasSelection
    let border = selection.insetBy(dx: -1, dy: -1)
    outline.frame = border
    dashes.frame = bounds
    dashes.path = CGPath(rect: border.insetBy(dx: 0.5, dy: 0.5), transform: nil)

    for (handle, dot) in handles {
      dot.isHidden = !showsHandles || (model.isRatioLocked && !handle.isCorner)
      dot.position = CGPoint(
        x: handle.left ? x - 0.5 : handle.right ? x + width + 0.5 : x + width / 2, y: handle.top ? y - 0.5 : handle.bottom ? y + height + 0.5 : y + height / 2)
    }

    CATransaction.commit()

    // The dimming fades, whatever the selection does
    CATransaction.begin()
    CATransaction.setAnimationDuration(0.5)
    for dim in dims { dim.opacity = isRecording ? 0.1 : 0.5 }
    CATransaction.commit()

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    sizeLabel.isHidden = !model.isResizing

    if model.isResizing {
      // The size, next to the pointer and on the display
      sizeLabel.string = "\(Int(width))\n\(Int(height))"
      let size = CGSize(width: 44, height: 26)
      let flipsX = bounds.width - pointer.x < 54
      let flipsY = bounds.height - pointer.y < 36
      sizeLabel.alignmentMode = flipsX ? .right : .left
      sizeLabel.frame = CGRect(
        x: flipsX ? pointer.x - size.width - 10 : pointer.x + 10, y: flipsY ? pointer.y - size.height - 10 : pointer.y + 10, width: size.width, height: size.height)
    }

    CATransaction.commit()
  }

  // MARK: The pointer

  private func location(_ event: NSEvent) -> NSPoint {
    let point = convert(event.locationInWindow, from: nil)
    // Whole points: the selection is in whole points
    return NSPoint(x: point.x.rounded(), y: point.y.rounded())
  }

  /// The handle at a point: a little larger than it looks, the corners first
  private func handle(at point: NSPoint) -> CropperModel.Handle? {
    handles.filter { !$0.layer.isHidden }.sorted { $0.handle.isCorner && !$1.handle.isCorner }.first {
      abs($0.layer.position.x - point.x) <= 7 && abs($0.layer.position.y - point.y) <= 7
    }?.handle
  }

  override func mouseDown(with event: NSEvent) {
    let point = location(event)
    pointer = point
    overlay?.pointerDown(at: point, on: handle(at: point))
  }

  override func mouseDragged(with event: NSEvent) {
    overlay?.pointerDragged(to: location(event))
  }

  override func mouseUp(with event: NSEvent) {
    overlay?.pointerUp()
  }

  /// A right-click anywhere but on the bar calls the cropper off, like Escape
  override func rightMouseDown(with event: NSEvent) {
    overlay?.escape()
  }

  override func keyDown(with event: NSEvent) {
    // Escape
    if event.keyCode == 53 { overlay?.escape() } else { super.keyDown(with: event) }
  }

  override func cancelOperation(_ sender: Any?) {
    overlay?.escape()
  }

  override func flagsChanged(with event: NSEvent) {
    overlay?.modifiersChanged(event.modifierFlags)
  }

  static func cursor(for handle: CropperModel.Handle) -> NSCursor {
    let position: NSCursor.FrameResizePosition
    switch (handle.top, handle.bottom, handle.left, handle.right) {
    case (true, _, true, _): position = .topLeft
    case (true, _, _, true): position = .topRight
    case (_, true, true, _): position = .bottomLeft
    case (_, true, _, true): position = .bottomRight
    case (true, _, _, _): position = .top
    case (_, true, _, _): position = .bottom
    case (_, _, true, _): position = .left
    default: position = .right
    }
    return NSCursor.frameResize(position: position, directions: .all)
  }

  override func resetCursorRects() {
    guard !isRecording else { return }

    // One cursor for the whole display while something is dragged
    if isMoving { return addCursorRect(bounds, cursor: .closedHand) }
    if isResizing, let currentHandle { return addCursorRect(bounds, cursor: CropperView.cursor(for: currentHandle)) }

    for dim in dims where !dim.frame.isEmpty { addCursorRect(dim.frame, cursor: .crosshair) }
    if !selection.isEmpty { addCursorRect(selection, cursor: .openHand) }

    for (handle, dot) in handles where !dot.isHidden {
      addCursorRect(NSRect(x: dot.position.x - 7, y: dot.position.y - 7, width: 14, height: 14), cursor: CropperView.cursor(for: handle))
    }

    if let bar = subviews.first, bar.alphaValue > 0, !bar.isHidden { addCursorRect(bar.frame, cursor: .arrow) }
  }
}

// MARK: - The bar

/// The bar with the record button. Two sets of controls share it: what to record (an area, a
/// window, the whole display) and, behind the crop button, the exact size and ratio of the area.
@MainActor
final class ActionBarView: NSView {
  weak var overlay: CropperOverlay?

  let recordButton = RecordButton()
  let widthField = NSTextField()
  let heightField = NSTextField()
  let ratioButton = NSButton()
  private let cropButton = NSButton()
  private let appsButton = NSButton()
  private let fullscreenButton = NSButton()
  private let moreButton = NSButton()
  private let backButton = NSButton()
  private let lockButton = NSButton()
  private let swapButton = NSButton()
  private var main: [NSView] = []
  private var advanced: [NSView] = []
  private var background: NSVisualEffectView?

  /// A layer does not follow the appearance by itself
  private func updateBorder() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      background?.layer?.borderColor = NSColor.separatorColor.cgColor
    }
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateBorder()
  }

  /// A right-click on the bar is not one next to it (which closes the cropper)
  override func rightMouseDown(with event: NSEvent) {}

  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }

  private func icon(_ button: NSButton, _ symbol: String, _ label: String, _ action: Selector) {
    button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?.withSymbolConfiguration(.init(pointSize: 15, weight: .medium))
    button.imagePosition = .imageOnly
    button.isBordered = false
    button.toolTip = label
    button.setAccessibilityLabel(label)
    button.target = self
    button.action = action
    button.contentTintColor = .labelColor
    button.frame.size = NSSize(width: 32, height: 32)
  }

  func build() {
    wantsLayer = true
    let background = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: ActionBarModel.width, height: ActionBarModel.height))
    // A material that is light in light mode and dark in dark mode, like the controls on it
    background.material = .popover
    background.blendingMode = .behindWindow
    background.state = .active
    background.wantsLayer = true
    background.layer?.cornerRadius = 12
    background.layer?.masksToBounds = true
    background.layer?.borderWidth = 0.5
    addSubview(background)
    self.background = background
    updateBorder()

    icon(cropButton, "crop", "Set the size of the area", #selector(toggleAdvanced))
    icon(appsButton, "macwindow", "Record a window", #selector(showApps))
    icon(fullscreenButton, "arrow.up.left.and.arrow.down.right", "Record the whole display", #selector(toggleFullscreen))
    icon(moreButton, "ellipsis", "More", #selector(showMore))
    icon(backButton, "chevron.left", "Back", #selector(toggleAdvanced))
    icon(lockButton, "link", "Keep the aspect ratio", #selector(toggleLock))
    icon(swapButton, "arrow.left.arrow.right", "Swap the width and the height", #selector(swap))

    ratioButton.bezelStyle = .accessoryBarAction
    ratioButton.target = self
    ratioButton.action = #selector(showRatios)
    ratioButton.imagePosition = .imageTrailing
    ratioButton.image = NSImage(systemSymbolName: "chevron.down", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 9, weight: .semibold))
    ratioButton.setAccessibilityLabel("Aspect ratio")
    ratioButton.frame.size = NSSize(width: 70, height: 24)

    for (field, label) in [(widthField, "Width"), (heightField, "Height")] {
      field.alignment = .center
      field.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
      field.bezelStyle = .roundedBezel
      field.placeholderString = label
      field.setAccessibilityLabel(label)
      field.delegate = overlay
      field.frame.size = NSSize(width: 62, height: 24)
      field.focusRingType = .default
    }

    // 200 on each side of the record button
    let place = { (view: NSView, x: CGFloat) in
      view.setFrameOrigin(NSPoint(x: x, y: (ActionBarModel.height - view.frame.height) / 2))
      self.addSubview(view)
    }

    place(cropButton, 56)
    place(appsButton, 112)
    place(fullscreenButton, 264 + 56)
    place(moreButton, 264 + 112)
    place(backButton, 12)
    place(ratioButton, 52)
    place(lockButton, 130)
    place(widthField, 272)
    place(heightField, 272 + 70)
    place(swapButton, 272 + 70 + 68)
    recordButton.frame = NSRect(x: 200, y: 0, width: 64, height: 64)
    recordButton.onClick = { [weak self] in self?.overlay?.record() }
    addSubview(recordButton)

    main = [cropButton, appsButton, fullscreenButton, moreButton]
    advanced = [backButton, ratioButton, lockButton, widthField, heightField, swapButton]
    widthField.nextKeyView = heightField
  }

  /// Shows the state. The size fields are left alone while one is typed in, unless `force`.
  func sync(_ model: CropperModel, isAdvanced: Bool, force: Bool = false) {
    for view in main { view.isHidden = isAdvanced }
    for view in advanced { view.isHidden = !isAdvanced }

    let accent = NSColor.controlAccentColor
    appsButton.contentTintColor = model.selectedApp.isEmpty ? .labelColor : accent
    fullscreenButton.contentTintColor = model.isFullscreen ? accent : .labelColor
    fullscreenButton.image = NSImage(
      systemSymbolName: model.isFullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
      accessibilityDescription: model.isFullscreen ? "Record an area" : "Record the whole display")?.withSymbolConfiguration(.init(pointSize: 15, weight: .medium))
    cropButton.isEnabled = !model.isFullscreen
    lockButton.contentTintColor = model.isRatioLocked ? accent : .tertiaryLabelColor
    lockButton.setAccessibilityValue(model.isRatioLocked ? "on" : "off")
    ratioButton.title = "\(model.ratio[0]):\(model.ratio[1])"
    recordButton.isArmed = model.hasSelection

    let isEditing = { (field: NSTextField) in field.currentEditor() != nil }
    let selection = model.selection
    if force || !isEditing(widthField) { widthField.stringValue = selection.width > 0 ? String(Int(selection.width)) : "" }
    if force || !isEditing(heightField) { heightField.stringValue = selection.height > 0 ? String(Int(selection.height)) : "" }
  }

  /// “Not that”: the value was not taken as typed
  func shake(_ field: NSView) {
    let animation = CAKeyframeAnimation(keyPath: "transform.translation.x")
    animation.values = [0, -5, 5, -4, 4, -2, 2, 0]
    animation.duration = 0.35
    field.wantsLayer = true
    field.layer?.add(animation, forKey: "shake")
  }

  @objc private func toggleAdvanced() { overlay?.toggleAdvanced() }
  @objc private func toggleFullscreen() { overlay?.toggleFullscreen() }
  @objc private func toggleLock() { overlay?.toggleRatioLock() }
  @objc private func swap() { overlay?.swapDimensions() }
  @objc private func showApps() { overlay?.showAppsMenu(below: appsButton) }
  @objc private func showMore() { overlay?.showCogMenu(below: moreButton) }
  @objc private func showRatios() { overlay?.showRatioMenu(below: ratioButton) }

  // The bar is dragged by its background

  private func location(_ event: NSEvent) -> NSPoint {
    guard let superview else { return .zero }
    return superview.convert(event.locationInWindow, from: nil)
  }

  override func mouseDown(with event: NSEvent) {
    overlay?.startMovingBar(at: location(event))
  }

  override func mouseDragged(with event: NSEvent) {
    overlay?.pointerDragged(to: location(event))
  }

  override func mouseUp(with event: NSEvent) {
    overlay?.pointerUp()
  }
}

/// The record button: a red dot once there is something to record
@MainActor
final class RecordButton: NSView {
  var onClick: (() -> Void)?
  var isArmed = false {
    didSet { if isArmed != oldValue { needsDisplay = true } }
  }

  override var acceptsFirstResponder: Bool { isArmed }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override var focusRingMaskBounds: NSRect { bounds.insetBy(dx: 8, dy: 8) }

  override init(frame: NSRect) {
    super.init(frame: frame)
    setAccessibilityRole(.button)
    setAccessibilityLabel("Record")
    toolTip = "Record"
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func drawFocusRingMask() {
    NSBezierPath(ovalIn: bounds.insetBy(dx: 8, dy: 8)).fill()
  }

  override func draw(_ dirtyRect: NSRect) {
    // The colours of text, which the system keeps readable on the bar in light and in dark mode:
    // a grey ring, darker on a light bar and lighter on a dark one
    let outer = NSBezierPath(ovalIn: bounds.insetBy(dx: 9, dy: 9))
    NSColor.labelColor.withAlphaComponent(isArmed ? 0.1 : 0.05).setFill()
    outer.fill()
    (isArmed ? NSColor.secondaryLabelColor : NSColor.tertiaryLabelColor).setStroke()
    outer.lineWidth = 2
    outer.stroke()

    let inner = NSBezierPath(ovalIn: bounds.insetBy(dx: 20, dy: 20))
    (isArmed ? NSColor.systemRed : NSColor.tertiaryLabelColor).setFill()
    inner.fill()
  }

  func performClick() {
    if isArmed { onClick?() }
  }

  override func mouseDown(with event: NSEvent) {}

  override func mouseUp(with event: NSEvent) {
    if bounds.contains(convert(event.locationInWindow, from: nil)) { performClick() }
  }

  override func keyDown(with event: NSEvent) {
    // Return and Space
    if event.keyCode == 36 || event.keyCode == 49 || event.keyCode == 76 { performClick() } else { super.keyDown(with: event) }
  }

  override func accessibilityPerformPress() -> Bool {
    performClick()
    return isArmed
  }
}
