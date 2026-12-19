package org.guideagent.modules.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

internal enum class RouteGpsSignal { WAITING, STALE, PROVIDER_UNAVAILABLE, PERMISSION_UNAVAILABLE, INVALID_FIX }

/** An explicit foreground subscription to the Android GNSS provider, with no fused or network location. */
internal class ForegroundRouteGps(
    private val context: Context,
    private val onFix: (RouteGpsFix) -> Unit,
    private val onSignal: (RouteGpsSignal) -> Unit
) {
    private val manager = context.getSystemService(LocationManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var lastDelivery: Long? = null
    private var staleReported = false
    var running = false
        private set

    private val listener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            if (!running || location.provider != LocationManager.GPS_PROVIDER) return
            lastDelivery = SystemClock.elapsedRealtime()
            staleReported = false
            @Suppress("DEPRECATION")
            val mock = if (Build.VERSION.SDK_INT >= 31) location.isMock else location.isFromMockProvider
            if (mock || !location.latitude.isFinite() || !location.longitude.isFinite() ||
                location.latitude !in -90.0..90.0 || location.longitude !in -180.0..180.0) {
                onSignal(RouteGpsSignal.INVALID_FIX)
                return
            }
            val accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else Double.NaN
            onFix(RouteGpsFix(RouteCoordinate(location.latitude, location.longitude), accuracy,
                location.elapsedRealtimeNanos / 1_000_000L))
        }

        override fun onProviderDisabled(provider: String) {
            if (provider == LocationManager.GPS_PROVIDER && running) {
                stop()
                onSignal(RouteGpsSignal.PROVIDER_UNAVAILABLE)
            }
        }

        override fun onProviderEnabled(provider: String) = Unit

        @Deprecated("Legacy location status callback")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    private val watchdog = object : Runnable {
        override fun run() {
            if (!running) return
            val last = lastDelivery
            if (last != null && SystemClock.elapsedRealtime() - last > RouteProgressMatcher.MAX_FIX_AGE_MILLIS && !staleReported) {
                staleReported = true
                onSignal(RouteGpsSignal.STALE)
            }
            if (running) handler.postDelayed(this, 1_000L)
        }
    }

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        stop()
        if (context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            onSignal(RouteGpsSignal.PERMISSION_UNAVAILABLE)
            return false
        }
        if (manager == null) {
            onSignal(RouteGpsSignal.PROVIDER_UNAVAILABLE)
            return false
        }
        return try {
            if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                onSignal(RouteGpsSignal.PROVIDER_UNAVAILABLE)
                return false
            }
            running = true
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1_000L, 0f, listener, Looper.getMainLooper())
            handler.postDelayed(watchdog, 1_000L)
            onSignal(RouteGpsSignal.WAITING)
            true
        } catch (_: SecurityException) {
            stop()
            onSignal(RouteGpsSignal.PERMISSION_UNAVAILABLE)
            false
        } catch (_: RuntimeException) {
            stop()
            onSignal(RouteGpsSignal.PROVIDER_UNAVAILABLE)
            false
        }
    }

    fun stop() {
        val wasRunning = running
        running = false
        lastDelivery = null
        staleReported = false
        handler.removeCallbacks(watchdog)
        if (wasRunning) runCatching { manager?.removeUpdates(listener) }
    }
}
