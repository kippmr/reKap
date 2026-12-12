// A JSON value that behaves like the one the pages and the profile's files were written with:
// objects keep the order of their keys and numbers print the way JavaScript prints them, so the
// files stay readable by hand and identical to what older builds wrote.
import Foundation

public enum JSON: Equatable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSON])
  case object(JSONObject)

  /// Key order does not matter for equality (see `JSONObject`)
  public static func == (a: JSON, b: JSON) -> Bool {
    switch (a, b) {
    case (.null, .null): return true
    case (.bool(let x), .bool(let y)): return x == y
    case (.number(let x), .number(let y)): return x == y
    case (.string(let x), .string(let y)): return x == y
    case (.array(let x), .array(let y)): return x == y
    case (.object(let x), .object(let y)): return x == y
    default: return false
    }
  }
}

/// Keys in the order they were added
public struct JSONObject: Equatable, Sendable {
  public private(set) var keys: [String] = []
  private var values: [String: JSON] = [:]

  public init() {}

  public init(_ pairs: [(String, JSON?)]) {
    for (key, value) in pairs { self[key] = value }
  }

  /// Setting `nil` leaves the key out, like a property that is `undefined` when it is written
  public subscript(key: String) -> JSON? {
    get { values[key] }
    set {
      if let newValue {
        if values.updateValue(newValue, forKey: key) == nil { keys.append(key) }
      } else if values.removeValue(forKey: key) != nil {
        keys.removeAll { $0 == key }
      }
    }
  }

  public var pairs: [(String, JSON)] { keys.map { ($0, values[$0]!) } }
  public func has(_ key: String) -> Bool { values[key] != nil }

  /// `{...self, ...other}`
  public func merging(_ other: JSONObject) -> JSONObject {
    var result = self
    for (key, value) in other.pairs { result[key] = value }
    return result
  }

  public static func == (a: JSONObject, b: JSONObject) -> Bool { a.values == b.values }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral,
  ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral, ExpressibleByNilLiteral
{
  public init(stringLiteral value: String) { self = .string(value) }
  public init(booleanLiteral value: Bool) { self = .bool(value) }
  public init(integerLiteral value: Int) { self = .number(Double(value)) }
  public init(floatLiteral value: Double) { self = .number(value) }
  public init(arrayLiteral elements: JSON...) { self = .array(elements) }
  public init(dictionaryLiteral elements: (String, JSON?)...) { self = .object(JSONObject(elements)) }
  public init(nilLiteral: ()) { self = .null }
}

// MARK: - Reading values the way the code that wrote them did

extension JSON {
  public subscript(key: String) -> JSON? {
    if case .object(let object) = self { return object[key] }
    return nil
  }

  public var string: String? { if case .string(let value) = self { return value } else { return nil } }
  public var bool: Bool? { if case .bool(let value) = self { return value } else { return nil } }
  public var array: [JSON]? { if case .array(let value) = self { return value } else { return nil } }
  public var object: JSONObject? { if case .object(let value) = self { return value } else { return nil } }

  /// A finite number
  public var number: Double? {
    if case .number(let value) = self, value.isFinite { return value }
    return nil
  }
}

public func asString(_ value: JSON?, _ fallback: String = "") -> String { value?.string ?? fallback }
public func asNumber(_ value: JSON?, _ fallback: Double = 0) -> Double { value?.number ?? fallback }
public func asBoolean(_ value: JSON?, _ fallback: Bool = false) -> Bool { value?.bool ?? fallback }
public func asObject(_ value: JSON?) -> JSONObject { value?.object ?? JSONObject() }
public func asList(_ value: JSON?) -> [JSON] { value?.array ?? [] }

/// How JavaScript prints a number: `5`, `0.25`, `13.5`, `1e+21`, `1e-7`
public func jsString(_ number: Double) -> String {
  if number.isNaN { return "NaN" }
  if number.isInfinite { return number < 0 ? "-Infinity" : "Infinity" }
  if number == 0 { return "0" }
  if number == number.rounded(), abs(number) < 9e15 { return String(Int64(number)) }

  // Swift prints the shortest digits that read back as the same number, like JavaScript, but
  // places the point and the exponent by other rules: take the digits and place them again
  let parts = "\(abs(number))".lowercased().components(separatedBy: "e")
  let mantissa = parts[0].components(separatedBy: ".")
  var digits = Array(mantissa.joined())
  // The point goes after this many digits
  var point = mantissa[0].count + (parts.count > 1 ? Int(parts[1]) ?? 0 : 0)

  while digits.count > 1, digits.first == "0" {
    digits.removeFirst()
    point -= 1
  }
  while digits.count > 1, digits.last == "0" { digits.removeLast() }

  let sign = number < 0 ? "-" : ""
  let count = digits.count

  if count <= point, point <= 21 { return sign + String(digits) + String(repeating: "0", count: point - count) }
  if 0 < point, point <= 21 { return sign + String(digits[..<point]) + "." + String(digits[point...]) }
  if -6 < point, point <= 0 { return sign + "0." + String(repeating: "0", count: -point) + String(digits) }

  let exponent = point - 1
  return sign + String(digits[0]) + (count > 1 ? "." + String(digits[1...]) : "") + "e" + (exponent < 0 ? "-" : "+") + String(abs(exponent))
}

/// `String(value)` in JavaScript, for the messages that quote what they were given
func jsDescription(_ value: JSON?) -> String {
  switch value {
  case nil: return "undefined"
  case .null?: return "null"
  case .bool(let value)?: return value ? "true" : "false"
  case .number(let value)?: return jsString(value)
  case .string(let value)?: return value
  case .array(let items)?: return items.map { $0 == .null ? "" : jsDescription($0) }.joined(separator: ",")
  case .object?: return "[object Object]"
  }
}

// MARK: - Writing

extension JSON {
  private static func quote(_ string: String) -> String {
    var result = "\""

    for scalar in string.unicodeScalars {
      switch scalar {
      case "\"": result += "\\\""
      case "\\": result += "\\\\"
      case "\n": result += "\\n"
      case "\r": result += "\\r"
      case "\t": result += "\\t"
      case "\u{08}": result += "\\b"
      case "\u{0C}": result += "\\f"
      default:
        if scalar.value < 0x20 {
          result += String(format: "\\u%04x", scalar.value)
        } else {
          result.unicodeScalars.append(scalar)
        }
      }
    }

    return result + "\""
  }

  private func write(into result: inout String, indent: String?, depth: Int, sortKeys: Bool) {
    let newline = indent.map { "\n" + String(repeating: $0, count: depth + 1) } ?? ""
    let closing = indent.map { "\n" + String(repeating: $0, count: depth) } ?? ""

    switch self {
    case .null: result += "null"
    case .bool(let value): result += value ? "true" : "false"
    case .number(let value): result += value.isFinite ? jsString(value) : "null"
    case .string(let value): result += JSON.quote(value)
    case .array(let items):
      if items.isEmpty {
        result += "[]"
        return
      }
      result += "["
      for (index, item) in items.enumerated() {
        result += (index == 0 ? "" : ",") + newline
        item.write(into: &result, indent: indent, depth: depth + 1, sortKeys: sortKeys)
      }
      result += closing + "]"
    case .object(let object):
      let pairs = sortKeys ? object.pairs.sorted { $0.0 < $1.0 } : object.pairs
      if pairs.isEmpty {
        result += "{}"
        return
      }
      result += "{"
      for (index, pair) in pairs.enumerated() {
        result += (index == 0 ? "" : ",") + newline + JSON.quote(pair.0) + (indent == nil ? ":" : ": ")
        pair.1.write(into: &result, indent: indent, depth: depth + 1, sortKeys: sortKeys)
      }
      result += closing + "}"
    }
  }

  /// `JSON.stringify(value)`, or with `indent`, `JSON.stringify(value, undefined, indent)`
  public func stringified(indent: String? = nil, sortKeys: Bool = false) -> String {
    var result = ""
    write(into: &result, indent: indent, depth: 0, sortKeys: sortKeys)
    return result
  }
}

// MARK: - Parsing

public struct JSONParseError: Error {}

private struct Parser {
  let bytes: [UInt8]
  var position = 0

  init(_ text: String) { bytes = Array(text.utf8) }

  mutating func skipSpace() {
    while position < bytes.count, [0x20, 0x0A, 0x0D, 0x09].contains(bytes[position]) { position += 1 }
  }

  mutating func expect(_ literal: String) throws {
    let expected = Array(literal.utf8)
    guard position + expected.count <= bytes.count, Array(bytes[position..<position + expected.count]) == expected else { throw JSONParseError() }
    position += expected.count
  }

  mutating func value() throws -> JSON {
    skipSpace()
    guard position < bytes.count else { throw JSONParseError() }

    switch bytes[position] {
    case UInt8(ascii: "{"):
      position += 1
      var object = JSONObject()
      skipSpace()
      if position < bytes.count, bytes[position] == UInt8(ascii: "}") {
        position += 1
        return .object(object)
      }
      while true {
        skipSpace()
        let key = try string()
        skipSpace()
        try expect(":")
        object[key] = try value()
        skipSpace()
        guard position < bytes.count else { throw JSONParseError() }
        if bytes[position] == UInt8(ascii: ",") {
          position += 1
        } else {
          try expect("}")
          return .object(object)
        }
      }
    case UInt8(ascii: "["):
      position += 1
      var items: [JSON] = []
      skipSpace()
      if position < bytes.count, bytes[position] == UInt8(ascii: "]") {
        position += 1
        return .array(items)
      }
      while true {
        items.append(try value())
        skipSpace()
        guard position < bytes.count else { throw JSONParseError() }
        if bytes[position] == UInt8(ascii: ",") {
          position += 1
        } else {
          try expect("]")
          return .array(items)
        }
      }
    case UInt8(ascii: "\""): return .string(try string())
    case UInt8(ascii: "t"):
      try expect("true")
      return .bool(true)
    case UInt8(ascii: "f"):
      try expect("false")
      return .bool(false)
    case UInt8(ascii: "n"):
      try expect("null")
      return .null
    default:
      let start = position
      while position < bytes.count, "+-0123456789.eE".utf8.contains(bytes[position]) { position += 1 }
      guard position > start, let number = Double(String(decoding: bytes[start..<position], as: UTF8.self)) else { throw JSONParseError() }
      return .number(number)
    }
  }

  mutating func hex4() throws -> UInt32 {
    guard position + 4 <= bytes.count, let value = UInt32(String(decoding: bytes[position..<position + 4], as: UTF8.self), radix: 16) else {
      throw JSONParseError()
    }
    position += 4
    return value
  }

  mutating func string() throws -> String {
    try expect("\"")
    var result: [UInt8] = []

    while position < bytes.count {
      let byte = bytes[position]
      position += 1

      if byte == UInt8(ascii: "\"") { return String(decoding: result, as: UTF8.self) }
      guard byte == UInt8(ascii: "\\") else {
        result.append(byte)
        continue
      }

      guard position < bytes.count else { break }
      let escape = bytes[position]
      position += 1

      switch escape {
      case UInt8(ascii: "n"): result.append(0x0A)
      case UInt8(ascii: "r"): result.append(0x0D)
      case UInt8(ascii: "t"): result.append(0x09)
      case UInt8(ascii: "b"): result.append(0x08)
      case UInt8(ascii: "f"): result.append(0x0C)
      case UInt8(ascii: "u"):
        var code = try hex4()
        // A pair of surrogates is one character
        if (0xD800..<0xDC00).contains(code), position + 1 < bytes.count, bytes[position] == UInt8(ascii: "\\"), bytes[position + 1] == UInt8(ascii: "u") {
          position += 2
          let low = try hex4()
          code = 0x10000 + ((code - 0xD800) << 10) + (low &- 0xDC00)
        }
        result.append(contentsOf: Array(String(Unicode.Scalar(code) ?? "\u{FFFD}").utf8))
      default: result.append(escape)
      }
    }

    throw JSONParseError()
  }
}

extension JSON {
  public init(parsing text: String) throws {
    var parser = Parser(text)
    self = try parser.value()
    parser.skipSpace()
    if parser.position != parser.bytes.count { throw JSONParseError() }
  }
}

// MARK: - To and from what Foundation and WebKit hand over

extension JSON {
  /// Dictionaries from Foundation have no order: their keys are sorted, so the result is always the same
  public init(any: Any?) {
    switch any {
    case let value as JSON: self = value
    case let number as NSNumber:
      self = CFGetTypeID(number) == CFBooleanGetTypeID() ? .bool(number.boolValue) : .number(number.doubleValue)
    case let string as String: self = .string(string)
    case let items as [Any]: self = .array(items.map { JSON(any: $0) })
    case let dictionary as [String: Any]:
      var object = JSONObject()
      for key in dictionary.keys.sorted() { object[key] = JSON(any: dictionary[key]) }
      self = .object(object)
    default: self = .null
    }
  }

  public var any: Any {
    switch self {
    case .null: return NSNull()
    case .bool(let value): return value
    case .number(let value): return value == value.rounded() && abs(value) < 9e15 ? NSNumber(value: Int64(value)) : NSNumber(value: value)
    case .string(let value): return value
    case .array(let items): return items.map(\.any)
    case .object(let object): return Dictionary(uniqueKeysWithValues: object.pairs.map { ($0.0, $0.1.any) })
    }
  }
}
