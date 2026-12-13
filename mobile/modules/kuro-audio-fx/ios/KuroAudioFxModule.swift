import ExpoModulesCore

public class KuroAudioFxModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KuroAudioFx")

    AsyncFunction("getCapabilitiesAsync") { () -> [String: Any] in
      return [
        "supported": false,
        "bands": []
      ]
    }

    AsyncFunction("applyEqAsync") { (_enabled: Bool, _bands: [Double], _bass: Int, _loudnessMb: Int) -> Bool in
      return false
    }
  }
}
