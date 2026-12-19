package org.guideagent.core

enum class AdditionalTool(val title: String, val request: String, val detail: String) {
    HUB("More assistance tools", "Show more assistance tools", "Reading, communication, scenes, routes and touch tools"),
    VOICE_WORKFLOW("Voice workflows", "Open voice workflows", "Enrol a voice and choose a supported workflow with a spoken challenge"),
    READ("Read text", "Read printed text", "English, Hindi, Tamil and Telugu OCR, with editable results"),
    COMMUNICATE("Sign and speak", "Open sign communication", "Recognize reference signs or teach a phrase, then speak or caption it"),
    SIGNS("Sign playback", "Open sign playback", "ISL video references, taught signs and local captioned media"),
    STORIES("Accessible stories", "Open accessible stories", "Read along with captions, sign references and taught signs"),
    SCENE("Describe and remember", "Describe surroundings", "Object descriptions and private scene memories"),
    SOCIAL("Facial cues", "Open facial cues", "Visible facial cues and opt-in known-person recognition"),
    SOUND_TRAINER("Custom sounds and names", "Open sound training", "Teach sounds and listen for a chosen name"),
    ROUTE("Accessible routes", "Open accessible routes", "Plan imported pedestrian routes, GPS progress and local accessibility reports"),
    BRAILLE("Braille touch reader", "Open Braille reader", "Read English or Hindi Braille and sensor alerts using six touch zones"),
    KIOSK("Kiosk and payment assistance", "Open kiosk help", "Read screen text and practise confirming payment details"),
    HOSPITAL_REGISTRATION("Hospital registration", "Start hospital registration", "Prepare check-in details and review them before handing them to the hospital"),
    CLIENT_REGISTRATION("Client registration", "Start client registration", "Prepare a registration for one client and review the details with them"),
    CONTACT("Trusted contact", "Open trusted contact", "Save a trusted person and prepare a call or message")
}
