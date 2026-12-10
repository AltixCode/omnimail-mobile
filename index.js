// Defines the Android background task for notification buttons. It has to run
// here: a headless start renders no route, so app/_layout.tsx is never loaded.
import "./src/services/notifications";
import "expo-router/entry";
