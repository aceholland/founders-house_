package org.guideagent.core

enum class AdditionalTool(val title: String, val request: String, val detail: String) {
    HUB("More assistance tools", "Show more assistance tools", "Reading, communication, scenes, routes and touch tools"),
    VOICE_WORKFLOW("Voice workflows", "Open voice workflows", "Enrol a voice and choose a supported workflow with a spoken challenge"),
    READ("Read text", "Read printed text", "English and Hindi OCR, with editable results"),
    COMMUNICATE("Sign and speak", "Open sign communication", "Teach signs, recognize an enrolled phrase and speak or caption it"),
    SIGNS("Sign playback", "Open sign playback", "Replay enrolled phrase landmarks from a text caption"),
    SCENE("Describe and remember", "Describe surroundings", "Object descriptions and private scene memories"),
    SOCIAL("Facial cues", "Open facial cues", "Optional descriptions of visible facial movements"),
    SOUND_TRAINER("Custom sounds and names", "Open sound training", "Teach sounds and listen for a chosen name"),
    ROUTE("Accessible routes", "Open accessible routes", "Plan a route on a local accessibility graph"),
    BRAILLE("Braille touch reader", "Open Braille reader", "Read English Braille cells using six touch zones"),
    KIOSK("Kiosk and payment assistance", "Open kiosk help", "Read screen text and practise confirming payment details"),
    CONTACT("Trusted contact", "Open trusted contact", "Save a trusted person and prepare a call or message")
}
