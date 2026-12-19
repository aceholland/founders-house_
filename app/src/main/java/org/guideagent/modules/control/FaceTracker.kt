/*
 * Adapted from Project Gameface Android FaceLandmarkerHelper (Apache-2.0).
 * Copyright 2024 Google LLC.
 * Changes: Kotlin, forehead recentering, named blendshapes and held/released actions.
 */
package org.guideagent.modules.control

import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarkerResult
import org.guideagent.core.GestureAction
import org.guideagent.core.Profile
import kotlin.math.abs

data class PointerFrame(val x: Float, val y: Float, val action: GestureAction?, val gestureHeld: Boolean, val time: Long)

class FaceTracker {
    private var samples = 0
    internal val calibrating: Boolean get() = samples in 1..CALIBRATION_FRAMES
    private var neutralX = 0f
    private var neutralY = 0f
    private var neutralYaw = 0f
    private val xFilter = PointerAxisFilter()
    private val yFilter = PointerAxisFilter()
    private val smileGate = GestureGate()
    private val turnGate = GestureGate()

    fun track(result: FaceLandmarkerResult, settings: Profile, now: Long): PointerFrame? {
        val landmarks = result.faceLandmarks().firstOrNull()
        if (landmarks == null || landmarks.size < 455) {
            reset()
            return null
        }
        // Forehead index 8 is the head-position anchor also used in Gameface.
        val head = landmarks[8]
        val nose = landmarks[1]
        val left = landmarks[234].x()
        val right = landmarks[454].x()
        val yaw = (nose.x() - (left + right) / 2f) / abs(left - right).coerceAtLeast(0.08f)
        if (samples < CALIBRATION_FRAMES) {
            neutralX += head.x() / CALIBRATION_FRAMES
            neutralY += head.y() / CALIBRATION_FRAMES
            neutralYaw += yaw / CALIBRATION_FRAMES
            samples++
            return null
        }

        val targetX = (0.5f + (neutralX - head.x()) * 3.8f).coerceIn(0.025f, 0.975f)
        val targetY = (0.5f + (head.y() - neutralY) * 4f).coerceIn(0.025f, 0.975f)
        val x = xFilter.update(targetX, now)
        val y = yFilter.update(targetY, now)
        val shapes = result.faceBlendshapes().orElse(emptyList()).firstOrNull().orEmpty()
        val smile = shapes.filter { it.categoryName() == "mouthSmileLeft" || it.categoryName() == "mouthSmileRight" }
            .map { it.score() }.average().takeIf { it.isFinite() }?.toFloat() ?: 0f
        val turn = (abs(yaw - neutralYaw) * 3.2f).coerceIn(0f, 1f)
        val smiled = smileGate.update(smile, settings.gestureSize, settings.holdMs, now)
        val turned = turnGate.update(turn, settings.gestureSize, settings.holdMs, now)
        val action = when {
            smiled && settings.smile != GestureAction.NONE -> settings.smile
            turned && settings.headTurn != GestureAction.NONE -> settings.headTurn
            else -> null
        }
        val gestureHeld = (settings.smile != GestureAction.NONE && smile >= settings.gestureSize * 0.65f) ||
            (settings.headTurn != GestureAction.NONE && turn >= settings.gestureSize * 0.65f)
        return PointerFrame(x, y, action, gestureHeld, now)
    }

    fun reset() {
        samples = 0
        neutralX = 0f
        neutralY = 0f
        neutralYaw = 0f
        xFilter.reset()
        yFilter.reset()
        smileGate.reset()
        turnGate.reset()
    }

    companion object { private const val CALIBRATION_FRAMES = 8 }
}

