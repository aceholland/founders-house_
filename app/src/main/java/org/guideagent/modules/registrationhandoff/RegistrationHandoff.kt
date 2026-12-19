package org.guideagent.modules.registrationhandoff

import android.app.AlertDialog
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.autofill.AutofillManager
import org.guideagent.ui.ToolActivity

internal fun Context.providerIdentity(pkg: String): ProviderIdentity? = try {
    val info = packageManager.getPackageInfo(pkg, 0)
    info.applicationInfo?.let { ProviderIdentity(pkg, it.uid, info.firstInstallTime) }
} catch (_: PackageManager.NameNotFoundException) { null }

internal object RegistrationHandoff {
    internal val grant = RegistrationGrant()
    fun cancel() = grant.clear()

    fun prepare(host: ToolActivity): Boolean {
        val manager = host.getSystemService(AutofillManager::class.java)
        if (manager == null || !manager.isAutofillSupported) {
            host.status("Android autofill is unavailable on this device. You can still review or export your form.")
            return false
        }
        if (manager.hasEnabledAutofillServices()) return true
        AlertDialog.Builder(host).setTitle("Use Guide Agent for autofill?")
            .setMessage("Android lets you choose one preferred autofill service. Selecting Guide Agent replaces your current choice until you change it back in Settings. Return here after setup and choose the provider handoff again.")
            .setNegativeButton("Keep current setting", null)
            .setPositiveButton("Open Android settings") { _, _ ->
                runCatching {
                    host.startActivity(Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE,
                        Uri.parse("package:" + host.packageName)))
                }.onFailure { host.status("Open Autofill service in Android Settings and select Guide Agent.") }
            }.show()
        return false
    }

    fun offer(host: ToolActivity, fullName: String, phone: String?, email: String?, authorizedUntilElapsed: Long) {
        cancel()
        if (!prepare(host)) return
        val values = buildMap {
            put(ContactField.NAME, fullName.trim())
            phone?.trim()?.takeIf(String::isNotEmpty)?.let { put(ContactField.PHONE, it) }
            email?.trim()?.takeIf(String::isNotEmpty)?.let { put(ContactField.EMAIL, it) }
        }
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val pm = host.packageManager
        val providers = pm.queryIntentActivities(main, 0).mapNotNull { result ->
            val activity = result.activityInfo
            val pkg = activity.packageName
            if (pkg == host.packageName || !activity.enabled || !activity.exported) return@mapNotNull null
            val identity = host.providerIdentity(pkg) ?: return@mapNotNull null
            val name = result.loadLabel(pm).toString().filterNot(Char::isISOControl).take(90)
            Target(name, identity, ComponentName(pkg, activity.name))
        }.distinctBy { it.identity }.sortedBy { it.label.lowercase() }
        if (providers.isEmpty()) {
            host.status("No installed provider apps are available to open.")
            return
        }
        val labels = providers.map { "${it.label}\n${it.identity.packageName}" }.toTypedArray()
        AlertDialog.Builder(host).setTitle("Choose your provider's Android app")
            .setItems(labels) { _, index ->
                val target = providers[index]
                val fields = values.keys.joinToString { it.label }
                AlertDialog.Builder(host).setTitle("Open ${target.label}?")
                    .setMessage("${target.identity.packageName}\n\nGuide Agent can offer your reviewed $fields on one compatible native form for up to two minutes from voice verification. Open registration, focus a contact field and select the Guide Agent suggestion. Review and submit in the provider app.")
                    .setNegativeButton("Cancel", null).setPositiveButton("Open provider app") { _, _ ->
                        val now = SystemClock.elapsedRealtime()
                        if (host.providerIdentity(target.identity.packageName) != target.identity ||
                            !grant.arm(target.identity, values, now, authorizedUntilElapsed)) {
                            host.status("This handoff expired or the provider changed. Verify and choose the app again.")
                            return@setPositiveButton
                        }
                        Handler(Looper.getMainLooper()).postDelayed({ grant.activePackage(SystemClock.elapsedRealtime()) },
                            minOf(authorizedUntilElapsed - now, 120_000L))
                        runCatching {
                            host.startActivity(Intent.makeMainActivity(target.component))
                        }.onFailure { cancel(); host.status("The provider app could not be opened.") }
                    }.show()
            }.setNegativeButton("Cancel", null).show()
    }

    private data class Target(val label: String, val identity: ProviderIdentity, val component: ComponentName)
}
