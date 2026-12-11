// Plugins: what counts as one, what it is offered for, what it may reach, and its settings.
import Foundation
import Testing

@testable import ReKapCore

private let package: JSON = [
  "name": "rekap-plugin-example",
  "version": "1.2.0",
  "description": "Uploads to Example",
  "homepage": "https://github.com/someone/rekap-plugin-example#readme",
  "rekap": [
    "apiVersion": 1,
    "title": "Example",
    "shareServices": [["title": "Upload to Example", "formats": ["gif", "mp4"]]],
    "permissions": ["network": ["api.example.com", "*.uploads.example.com"], "clipboard": true],
    "config": [
      "token": ["title": "API token", "type": "string", "required": true],
      "private": ["title": "Private uploads", "type": "boolean", "default": true],
      "quality": ["title": "Quality", "enum": ["low", "high"], "default": "high"],
      "color": ["title": "Color", "customType": "hexColor"],
    ],
  ],
]

private func changed(_ change: (inout JSONObject) -> Void) -> JSON {
  var copy = package.object!
  var manifest = copy["rekap"]!.object!
  change(&manifest)
  copy["rekap"] = .object(manifest)
  return .object(copy)
}

private struct Installed {
  let directory: String
  let core = Core()

  init(_ packages: [JSON] = [package]) throws {
    directory = try temporaryDirectory("rekap-plugins")

    for package in packages {
      let folder = "\(directory)/plugins/\(Plugin.folder(asString(package["name"])))"
      try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
      try package.stringified().write(toFile: "\(folder)/package.json", atomically: false, encoding: .utf8)
      try "module.exports = {}".write(toFile: "\(folder)/plugin.js", atomically: false, encoding: .utf8)
    }

    _ = try core.call("configure", ["userData": .string(directory)])
  }

  func remove() { try? FileManager.default.removeItem(atPath: directory) }
}

@Test func readsAManifest() throws {
  let plugin = try Plugin(package: package, directory: "/plugins/rekap-plugin-example")
  #expect(plugin.title == "Example")
  #expect(plugin.json["main"] == "/plugins/rekap-plugin-example/plugin.js")
  #expect(plugin.canUseClipboard)
  #expect(!plugin.canNotify)
}

@Test func refusesWhatIsNotAPlugin() {
  let broken: [(JSON, String)] = [
    (["name": "left-pad"], "no “rekap” entry"),
    (["name": "../escape", "rekap": [:]], "not a package"),
    (changed { $0["apiVersion"] = 2 }, "another version"),
    (changed { $0["main"] = "../../elsewhere.js" }, "outside of its package"),
    (changed { $0["main"] = "/usr/bin/thing.js" }, "outside of its package"),
    (changed { $0["shareServices"] = [] }, "has to declare"),
    (changed { $0["shareServices"] = [["title": "Upload", "formats": ["tiff"]]] }, "formats reKap does not make"),
    (changed { $0["shareServices"] = [["title": "A", "formats": ["gif"]], ["title": "A", "formats": ["mp4"]]] }, "title of its own"),
    (changed { $0["permissions"] = ["network": ["https://api.example.com/path"]] }, "not a host name"),
    (changed { $0["permissions"] = ["network": ["*"]] }, "not a host name"),
    (changed { $0["config"] = ["token": "string"] }, "settings reKap cannot read"),
  ]

  for (package, reason) in broken {
    do {
      _ = try Plugin(package: package, directory: "")
      Issue.record("accepted: \(reason)")
    } catch {
      #expect((error as? CoreError)?.message.contains(reason) == true, "\(error)")
    }
  }
}

@Test func onlyReachesTheHostsItDeclared() throws {
  let plugin = try Plugin(package: package, directory: "")
  #expect(plugin.allowsRequest(to: "https://api.example.com/v1/upload?x=1"))
  #expect(plugin.allowsRequest(to: "https://eu.uploads.example.com/"))
  #expect(!plugin.allowsRequest(to: "http://api.example.com/"))
  #expect(!plugin.allowsRequest(to: "https://example.com/"))
  #expect(!plugin.allowsRequest(to: "https://uploads.example.com/"))
  #expect(!plugin.allowsRequest(to: "https://api.example.com.evil.net/"))
  #expect(!plugin.allowsRequest(to: "https://evil.net/?https://api.example.com"))
  #expect(!plugin.allowsRequest(to: "https://api.example.com@evil.net/"))
  #expect(!plugin.allowsRequest(to: "file:///etc/passwd"))
  #expect(!plugin.allowsRequest(to: "not a url"))
}

@Test func offersInstalledPluginsInTheExportMenu() throws {
  let installed = try Installed()
  defer { installed.remove() }
  let core = installed.core

  let listed = try core.call("plugins.installed").array ?? []
  #expect(listed.map { $0["name"] } == ["rekap-plugin-example"])
  #expect(listed[0]["prettyName"] == "Example")
  #expect(listed[0]["hasConfig"] == true)
  // The required token is missing
  #expect(listed[0]["isValid"] == false)
  #expect(listed[0]["repoUrl"] == "https://github.com/someone/rekap-plugin-example")

  let formats = try core.call("editorOptions.state")["formats"]?.array ?? []
  let titles = { (format: String) in formats.first { $0["format"]?.string == format }?["plugins"]?.array?.map { asString($0["title"]) } ?? [] }
  #expect(titles("gif").contains("Upload to Example"))
  #expect(titles("mp4").contains("Upload to Example"))
  #expect(!titles("webm").contains("Upload to Example"))

  let isService = { (title: String, format: String) in
    try core.call("exports.isShareService", ["pluginName": "rekap-plugin-example", "serviceTitle": .string(title), "format": .string(format)]) == true
  }
  #expect(try isService("Upload to Example", "gif"))
  #expect(try !isService("Upload to Example", "webm"))
  #expect(try !isService("Something else", "gif"))

  let service = try core.call("plugins.service", ["pluginName": "rekap-plugin-example", "serviceTitle": "Upload to Example"])
  #expect(service["main"] == .string("\(installed.directory)/plugins/rekap-plugin-example/plugin.js"))
  #expect(service["config"] == ["private": true, "quality": "high"])
  #expect(service["isConfigValid"] == false)
  #expect(try core.call("plugins.service", ["pluginName": "rekap-plugin-example", "serviceTitle": "Nope"]) == .null)
}

@Test func leavesOutFoldersThatAreNotPlugins() throws {
  let other = changed { $0["title"] = "Other" }
  var renamed = other.object!
  renamed["name"] = "@someone/rekap-other"
  let installed = try Installed([package, .object(renamed)])
  defer { installed.remove() }
  let plugins = "\(installed.directory)/plugins"

  // No script, not a plugin, and a plugin in a folder that is not its own
  try FileManager.default.removeItem(atPath: "\(plugins)/rekap-plugin-example/plugin.js")
  try FileManager.default.createDirectory(atPath: "\(plugins)/notes", withIntermediateDirectories: true)
  try FileManager.default.copyItem(atPath: "\(plugins)/@someone+rekap-other", toPath: "\(plugins)/impostor")

  #expect(try installed.core.call("plugins.refresh").array?.map { $0["name"] } == ["@someone/rekap-other"])
}

@Test func checksAndStoresSettings() throws {
  let installed = try Installed()
  defer { installed.remove() }
  let core = installed.core
  let set = { (key: String, value: JSON?) in try core.call("plugins.config.set", ["pluginName": "rekap-plugin-example", "key": .string(key), "value": value]) }
  let errors = { (state: JSON) in state["validators"]?.array?.first?["errors"]?.array?.map { "\(asString($0["dataPath"])) \(asString($0["message"]))" } ?? [] }

  #expect(errors(try core.call("plugins.config.state", ["pluginName": "rekap-plugin-example"])) == [".token is required"])
  #expect(errors(try set("token", "abc")) == [])
  #expect(errors(try set("private", "yes")) == [".private should be on or off"])
  #expect(errors(try set("private", false)) == [])
  #expect(errors(try set("quality", "medium")) == [".quality should be one of the options"])
  #expect(errors(try set("color", "orange")) == [".quality should be one of the options", ".color should be a color like #ff5500"])
  #expect(errors(try set("color", "#f50")) == [".quality should be one of the options"])

  // Without a value a key goes back to its default
  let state = try set("quality", nil)
  #expect(errors(state) == [])
  #expect(state["values"] == ["token": "abc", "private": false, "quality": "high", "color": "#f50"])
  #expect(try core.call("plugins.installed").array?.first?["isValid"] == true)

  #expect(throws: CoreError("The plugin “rekap-plugin-example” has no setting “nope”")) { try set("nope", 1) }
  #expect(throws: CoreError("The plugin “other” is not installed")) { try core.call("plugins.config.state", ["pluginName": "other"]) }
}

@Test func removingAPluginRemovesItsSettings() throws {
  let installed = try Installed()
  defer { installed.remove() }
  let core = installed.core
  _ = try core.call("plugins.config.set", ["pluginName": "rekap-plugin-example", "key": "token", "value": "abc"])

  let removed = try core.call("plugins.remove", ["name": "rekap-plugin-example"])
  #expect(removed["isInstalled"] == false)
  #expect(try core.call("plugins.installed") == [])
  #expect(!FileManager.default.fileExists(atPath: "\(installed.directory)/plugins/rekap-plugin-example"))
  #expect(try String(contentsOfFile: "\(installed.directory)/plugin-config.json", encoding: .utf8) == "{}")
  #expect(try core.call("plugins.remove", ["name": "rekap-plugin-example"]) == .null)
}

@Test func listsWhatNpmHas() throws {
  let installed = try Installed()
  defer { installed.remove() }
  var other = package.object!
  other["name"] = "rekap-plugin-other"
  var old = changed { $0["apiVersion"] = 0 }.object!
  old["name"] = "rekap-plugin-old"

  let listed = try installed.core.call(
    "plugins.fromRegistry",
    [
      "packages": [
        ["name": "rekap-plugin-example"], ["name": "rekap-plugin-other", "links": ["npm": "https://www.npmjs.com/package/rekap-plugin-other"]],
        ["name": "rekap-plugin-old"], ["name": "rekap-plugin-unfetched"], ["name": "Not A Name"],
      ],
      "details": ["rekap-plugin-other": .object(other), "rekap-plugin-old": .object(old)],
    ]
  ).array ?? []

  // Without what is installed already and what could not be looked up
  #expect(listed.map { $0["name"] } == ["rekap-plugin-other", "rekap-plugin-old"])
  #expect(listed.map { $0["isCompatible"] } == [true, false])
  #expect(listed.allSatisfy { $0["isInstalled"] == false })
}
