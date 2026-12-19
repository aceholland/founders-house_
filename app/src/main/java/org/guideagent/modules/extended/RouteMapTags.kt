package org.guideagent.modules.extended

import kotlin.math.tan

/** Shared interpretation of map attributes used by the GeoJSON and OSM XML import paths. */
internal object RouteMapTags {
    private val pedestrianHighways = setOf("footway", "path", "corridor", "steps", "pedestrian", "living_street")
    private val roadHighways = setOf("primary", "secondary", "tertiary", "residential", "service", "unclassified",
        "road", "track", "cycleway", "bridleway")
    private val permissionTags = setOf("yes", "designated", "permissive")
    private val restrictedFoot = setOf("no", "private", "use_sidepath", "destination")
    private val widthPattern = Regex("^([0-9]+(?:[.,][0-9]+)?)\\s*(m|meter|meters|metre|metres|cm|ft|feet|in|inch|inches|')?$")
    private val feetInches = Regex("^([0-9]+)'\\s*([0-9]+(?:[.,][0-9]+)?)\\\"$")

    fun kind(tags: Map<String, String>): RouteKind? {
        val highway = tags["highway"]
        val foot = tags["foot"]
        if (foot in restrictedFoot || tags["access"] in restrictedFoot || tags["area"] == "yes") return null
        return when {
            highway == "steps" || (highway in pedestrianHighways && (tags["step_count"]?.toIntOrNull() ?: 0) > 0) -> RouteKind.STEPS
            highway == "footway" && tags["footway"] == "crossing" -> RouteKind.CROSSING
            highway == "path" && tags["path"] == "crossing" -> RouteKind.CROSSING
            highway == "footway" && tags["footway"] == "sidewalk" -> RouteKind.SIDEWALK
            highway == "living_street" -> RouteKind.SHARED_ROAD
            highway == "pedestrian" -> RouteKind.PEDESTRIAN
            highway in pedestrianHighways -> RouteKind.FOOTWAY
            highway in roadHighways && foot in permissionTags -> RouteKind.SHARED_ROAD
            else -> null
        }
    }

    fun curb(tags: Map<String, String>): RouteCurb = when (tags["kerb"]) {
        "lowered" -> RouteCurb.LOWERED
        "flush", "no" -> RouteCurb.FLUSH
        "rolled" -> RouteCurb.ROLLED
        "raised" -> RouteCurb.RAISED
        else -> if (tags["barrier"] == "kerb" || "kerb" in tags) RouteCurb.UNKNOWN else RouteCurb.NONE
    }

    fun wheelchair(tags: Map<String, String>): RouteWheelchairAccess = when (tags["wheelchair"]) {
        "yes", "designated" -> RouteWheelchairAccess.YES
        "limited" -> RouteWheelchairAccess.LIMITED
        "no", "private" -> RouteWheelchairAccess.NO
        else -> if (tags["barrier"] in setOf("stile", "turnstile", "kissing_gate")) RouteWheelchairAccess.NO
            else RouteWheelchairAccess.UNKNOWN
    }

    fun width(tags: Map<String, String>): Double? = listOfNotNull(parseWidth(tags["width"]),
        parseWidth(tags["est_width"]), parseWidth(tags["maxwidth:physical"])).minOrNull()

    private fun parseWidth(value: String?): Double? {
        val text = value?.trim()?.lowercase() ?: return null
        feetInches.matchEntire(text)?.let { match ->
            val feet = match.groupValues[1].toDoubleOrNull() ?: return null
            val inches = number(match.groupValues[2]) ?: return null
            return (feet * 0.3048 + inches * 0.0254).takeIf { it.isFinite() && it > 0 }
        }
        val match = widthPattern.matchEntire(text) ?: return null
        val amount = number(match.groupValues[1]) ?: return null
        val metres = when (match.groupValues[2]) {
            "cm" -> amount / 100
            "ft", "feet", "'" -> amount * 0.3048
            "in", "inch", "inches" -> amount * 0.0254
            else -> amount
        }
        return metres.takeIf { it.isFinite() && it > 0 }
    }

    fun incline(value: String?, osmPercent: Boolean): Double? {
        val text = value?.trim()?.lowercase() ?: return null
        val grade = when {
            text.endsWith('%') -> number(text.dropLast(1).trim())?.div(100)
            text.endsWith('°') -> number(text.dropLast(1).trim())?.takeIf { it > -90 && it < 90 }
                ?.let { tan(Math.toRadians(it)) }
            else -> number(text)?.let { if (osmPercent) it / 100 else it }
        }
        return grade?.takeIf { it.isFinite() }
    }

    fun direction(tags: Map<String, String>): RouteDirection? {
        val forwardBlocked = tags["foot:forward"] in restrictedFoot
        val backwardBlocked = tags["foot:backward"] in restrictedFoot
        val oneWay = tags["oneway:foot"]
        val forward = !forwardBlocked && oneWay != "-1"
        val reverse = !backwardBlocked && oneWay !in setOf("yes", "1", "true")
        return when {
            forward && reverse -> RouteDirection.BOTH
            forward -> RouteDirection.FORWARD
            reverse -> RouteDirection.REVERSE
            else -> null
        }
    }

    private fun number(text: String): Double? = text.replace(',', '.').toDoubleOrNull()
}
