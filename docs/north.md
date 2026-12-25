# North

East-facing plots, Vastu remarks and the compass need the true north. Many drawings do not have north at the top, so the app asks for it or finds it.

**From a location.** Paste a Google Maps link or `latitude, longitude`. No Google key is needed and no AI is used.

1. The coordinates are read from the text of the link. A short link is opened once by the local server to get its full text; only Google addresses are opened.
2. The roads around that point are fetched from OpenStreetMap.
3. The roads in the drawing are turned and moved until they lie best on the real ones (`src/io/northfit.js`). The turn is the north angle. The move stays close to the given point.
4. The app says how well it fits. A weak fit is not used without asking.

This needs public roads in the drawing. If there are none, or the area has few roads on OpenStreetMap, set north by hand: top, right, bottom or left, or click the compass.

The place you give is sent to OpenStreetMap servers. Do not use this step if the location is confidential.

Vastu remarks follow common practice. They are not a Vastu certificate.
