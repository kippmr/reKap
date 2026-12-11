// Plugins: packages from npm that add destinations to the export menu (“Upload to …”).
//
// A plugin is one JavaScript file and a `rekap` entry in its package.json that says, without
// running anything, what the plugin offers and what it may use:
//
//   "rekap": {
//     "apiVersion": 1,
//     "main": "plugin.js",
//     "shareServices": [{"title": "Upload to Example", "formats": ["gif", "mp4"]}],
//     "permissions": {"network": ["api.example.com"], "clipboard": true, "notifications": true},
//     "config": {"token": {"title": "API token", "type": "string", "required": true}}
//   }
//
// The app downloads, installs and runs them (ReKapApp/Plugins.swift); what is valid, what is
// offered and what is allowed is decided here.
import Foundation

/// What a running plugin is held to. The app asks from the thread a plugin runs on.
public enum PluginRules {
  /// `https` only, to a host the plugin declared: `api.example.com`, or `*.example.com` for the hosts under it
  public static func allowsRequest(to url: String, hosts: [String]) -> Bool {
    guard let components = URLComponents(string: url), components.scheme?.lowercased() == "https", let host = components.host?.lowercased(),
      components.user == nil, components.password == nil
    else { return false }

    return hosts.contains { allowed in
      allowed.hasPrefix("*.") ? host.hasSuffix(String(allowed.dropFirst(1))) : host == allowed
    }
  }
}

struct Plugin {
  static let apiVersion = 1.0
  static let keyword = "rekap-plugin"

  struct Service {
    var title: String
    var formats: [String]
  }

  var name: String
  var version: String
  var description: String?
  var title: String
  /// Where it is installed
  var directory: String
  /// The script, relative to `directory`
  var main: String
  var shareServices: [Service]
  /// Hosts it may send requests to: `api.example.com`, or `*.example.com` for every host under it
  var network: [String]
  var canUseClipboard: Bool
  var canNotify: Bool
  /// Key -> its schema: `title`, `description`, `type`, `enum`, `customType`, `required`, `default`
  var config: JSONObject
  var link: String?

  private static let namePattern = Pattern(#"^(?:@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$"#)
  private static let hostPattern = Pattern(#"^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$"#)

  static func isName(_ name: String) -> Bool { name.utf8.count <= 214 && namePattern.matches(name) }

  /// The folder of a plugin in the plugins directory: a scoped name has a slash
  static func folder(_ name: String) -> String { name.replacingOccurrences(of: "/", with: "+") }

  /// Checks a package.json. The message of what is thrown is for the person installing the plugin.
  init(package: JSON?, directory: String) throws {
    guard let package, package.object != nil, let name = package["name"]?.string, Plugin.isName(name) else {
      throw CoreError("This is not a package reKap can install")
    }
    guard let manifest = package["rekap"], manifest.object != nil else {
      throw CoreError("“\(name)” is not a reKap plugin: its package.json has no “rekap” entry")
    }
    guard manifest["apiVersion"]?.number == Plugin.apiVersion else {
      throw CoreError("“\(name)” was made for another version of reKap (plugin API \(jsDescription(manifest["apiVersion"])), this is \(jsString(Plugin.apiVersion)))")
    }

    let main = asString(manifest["main"], "plugin.js")
    // A file of the package itself
    guard !main.isEmpty, !main.hasPrefix("/"), !Path.normalize(main).hasPrefix(".."), main.hasSuffix(".js") else {
      throw CoreError("“\(name)” names a script outside of its package")
    }

    let services = try asList(manifest["shareServices"]).map { service -> Service in
      let formats = asList(service["formats"]).compactMap(\.string)
      guard let title = service["title"]?.string, !title.isEmpty, title.count <= 80, !formats.isEmpty, formats.allSatisfy(Core.formats.contains) else {
        throw CoreError("“\(name)” declares a share service without a title or with formats reKap does not make")
      }
      return Service(title: title, formats: formats)
    }

    guard !services.isEmpty, Set(services.map(\.title)).count == services.count else {
      throw CoreError("“\(name)” has to declare its share services, each with a title of its own")
    }

    let permissions = manifest["permissions"]
    let network = asList(permissions?["network"]).compactMap(\.string)
    guard network.count == asList(permissions?["network"]).count, network.allSatisfy(Plugin.hostPattern.matches) else {
      throw CoreError("“\(name)” asks for network access to something that is not a host name")
    }

    let config = asObject(manifest["config"])
    guard config.pairs.allSatisfy({ $0.1.object != nil }) else { throw CoreError("“\(name)” has settings reKap cannot read") }

    self.name = name
    self.version = asString(package["version"])
    self.description = package["description"]?.string
    self.title = asString(manifest["title"], name)
    self.directory = directory
    self.main = Path.normalize(main)
    self.shareServices = services
    self.network = network
    self.canUseClipboard = permissions?["clipboard"] == true
    self.canNotify = permissions?["notifications"] == true
    self.config = config
    self.link = package["homepage"]?.string
  }

  var json: JSON {
    [
      "name": .string(name),
      "version": .string(version),
      "title": .string(title),
      "directory": .string(directory),
      "main": .string(Path.join(directory, main)),
      "shareServices": .array(shareServices.map { ["title": .string($0.title), "formats": .array($0.formats.map(JSON.string))] }),
      "permissions": ["network": .array(network.map(JSON.string)), "clipboard": .bool(canUseClipboard), "notifications": .bool(canNotify)],
    ]
  }

  func allowsRequest(to url: String) -> Bool { PluginRules.allowsRequest(to: url, hosts: network) }

  // MARK: Settings

  private static let hexColor = Pattern("^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")

  /// The stored values with the defaults of the keys that have none
  func values(_ stored: JSONObject) -> JSONObject {
    var values = JSONObject()
    for (key, schema) in config.pairs {
      values[key] = stored[key] ?? schema["default"]
    }
    return values
  }

  /// What is wrong with the values: `{dataPath: ".key", message}` for each
  func errors(in values: JSONObject) -> [JSON] {
    var errors: [JSON] = []
    let report = { (key: String, message: String) in errors.append(["dataPath": .string(".\(key)"), "message": .string(message)]) }

    for (key, schema) in config.pairs {
      guard let value = values[key], value != .null, value != "" else {
        if schema["required"] == true { report(key, "is required") }
        continue
      }

      if let options = schema["enum"]?.array {
        if !options.contains(value) { report(key, "should be one of the options") }
        continue
      }

      switch asString(schema["customType"], asString(schema["type"], "string")) {
      case "boolean": if value.bool == nil { report(key, "should be on or off") }
      case "number": if value.number == nil { report(key, "should be a number") }
      case "hexColor": if !(value.string.map(Plugin.hexColor.matches) ?? false) { report(key, "should be a color like #ff5500") }
      case "keyboardShortcut": if !(value.string.map(Accelerator.isValid) ?? false) { report(key, "should be a shortcut like Command+Shift+U") }
      default: if value.string == nil { report(key, "should be text") }
      }
    }

    return errors
  }
}

extension Core {
  var pluginsDirectory: String { Path.join(environment.userData, "plugins") }

  /// Reads the plugins directory: one folder per plugin. A folder can be a link to a plugin that
  /// is being written. What is not a valid plugin is left out.
  func refreshPlugins() {
    let folders = (try? FileManager.default.contentsOfDirectory(atPath: pluginsDirectory)) ?? []

    plugins = folders.sorted().compactMap { folder in
      let directory = Path.join(pluginsDirectory, folder)
      guard let text = try? String(contentsOfFile: Path.join(directory, "package.json"), encoding: .utf8), let package = try? JSON(parsing: text),
        let plugin = try? Plugin(package: package, directory: directory), Plugin.folder(plugin.name) == folder,
        Files.isFile(Path.join(directory, plugin.main))
      else { return nil }
      return plugin
    }
  }

  private func storedConfig(_ plugin: Plugin) -> JSONObject { asObject(readStore("plugin-config")[plugin.name]) }

  private static let readmeFragment = Pattern("#.*$")

  private func info(
    name: String, title: String, version: String?, description: String?, link: String?, isCompatible: Bool, isInstalled: Bool, plugin: Plugin?
  ) -> JSON {
    let link = link ?? "https://www.npmjs.com/package/\(name)"

    return [
      "name": .string(name),
      "prettyName": .string(title),
      "version": version.map(JSON.string),
      "description": description.map(JSON.string),
      "link": .string(link),
      "repoUrl": .string(Core.readmeFragment.replacing(link, with: "")),
      "isCompatible": .bool(isCompatible),
      "isInstalled": .bool(isInstalled),
      "isBuiltIn": false,
      "isSymLink": plugin.map { .bool((try? FileManager.default.destinationOfSymbolicLink(atPath: $0.directory)) != nil) },
      "hasConfig": plugin.map { .bool(!$0.config.keys.isEmpty) },
      "isValid": plugin.map { .bool($0.errors(in: $0.values(storedConfig($0))).isEmpty) },
    ]
  }

  /// A plugin as the Preferences list it
  func pluginInfo(_ plugin: Plugin, isInstalled: Bool) -> JSON {
    info(
      name: plugin.name, title: plugin.title, version: plugin.version, description: plugin.description, link: plugin.link, isCompatible: true,
      isInstalled: isInstalled, plugin: isInstalled ? plugin : nil)
  }

  /// The plugins npm lists that are not installed. `packages`: the `package` objects of the
  /// registry search; `details`: for each name, its latest package.json (or nothing when it could not be fetched).
  func registryPlugins(_ packages: [JSON], _ details: JSONObject) -> [JSON] {
    packages.compactMap { package -> JSON? in
      guard let name = package["name"]?.string, Plugin.isName(name), !plugins.contains(where: { $0.name == name }), let manifest = details[name],
        manifest["deprecated"] == nil
      else { return nil }

      // What cannot be installed is still listed, as not compatible
      let plugin = try? Plugin(package: manifest, directory: "")
      return info(
        name: name, title: plugin?.title ?? name, version: manifest["version"]?.string, description: manifest["description"]?.string,
        link: manifest["homepage"]?.string ?? package["links"]?["npm"]?.string, isCompatible: plugin != nil, isInstalled: false, plugin: nil)
    }
  }

  /// Deletes an installed plugin and its settings. Returns it as it can be installed again, or `null`.
  func removePlugin(_ name: String) -> JSON {
    guard let plugin = plugins.first(where: { $0.name == name }) else { return .null }

    // A link to a plugin that is being written: only the link goes
    Files.remove(Path.join(pluginsDirectory, Plugin.folder(name)))
    var config = readStore("plugin-config")
    if config.has(name) {
      config[name] = nil
      writeStore("plugin-config", config)
    }

    refreshPlugins()
    return pluginInfo(plugin, isInstalled: false)
  }

  /// What the app needs to run a share service: the script, what the plugin may use and its settings. `null` when there is none.
  func pluginService(_ pluginName: String, _ serviceTitle: String) -> JSON {
    guard let plugin = plugins.first(where: { $0.name == pluginName }), plugin.shareServices.contains(where: { $0.title == serviceTitle }) else {
      return .null
    }

    let values = plugin.values(storedConfig(plugin))
    guard var service = plugin.json.object else { return .null }
    service["serviceTitle"] = .string(serviceTitle)
    service["config"] = .object(values)
    service["isConfigValid"] = .bool(plugin.errors(in: values).isEmpty)
    return .object(service)
  }

  func pluginAllowsRequest(_ pluginName: String, _ url: String) -> Bool {
    plugins.first { $0.name == pluginName }?.allowsRequest(to: url) ?? false
  }

  private func plugin(named name: String) throws -> Plugin {
    guard let plugin = plugins.first(where: { $0.name == name }) else { throw CoreError("The plugin “\(name)” is not installed") }
    return plugin
  }

  /// What the settings window of a plugin shows
  func pluginConfigState(_ pluginName: String) throws -> JSON {
    let plugin = try plugin(named: pluginName)
    let values = plugin.values(storedConfig(plugin))

    return [
      "pluginName": .string(plugin.name),
      "validators": [
        [
          "title": .string(plugin.title), "description": plugin.description.map(JSON.string), "config": .object(plugin.config),
          // The order the plugin declares them in, which an object does not keep on its way to the page
          "keys": .array(plugin.config.keys.map(JSON.string)), "errors": .array(plugin.errors(in: values)),
        ]
      ],
      "values": .object(values),
    ]
  }

  /// Stores one setting; without a value the key goes back to its default. An invalid value is
  /// stored as well: the window shows what is wrong with it while it is being typed.
  func setPluginConfig(_ pluginName: String, _ key: String, _ value: JSON?) throws -> JSON {
    let plugin = try plugin(named: pluginName)
    guard plugin.config.has(key) else { throw CoreError("The plugin “\(pluginName)” has no setting “\(key)”") }

    var config = readStore("plugin-config")
    var values = asObject(config[pluginName])
    values[key] = value == .null ? nil : value
    config[pluginName] = .object(values)
    writeStore("plugin-config", config)
    return try pluginConfigState(pluginName)
  }
}
