package expo.modules.kurocookiebridge

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KuroCookieBridgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KuroCookieBridge")

    AsyncFunction("getCookiesAsync") { url: String ->
      val manager = CookieManager.getInstance()
      manager.flush()
      manager.getCookie(url) ?: ""
    }

    AsyncFunction("clearCookiesAsync") {
      val manager = CookieManager.getInstance()
      manager.removeAllCookies(null)
      manager.flush()
    }
  }
}
