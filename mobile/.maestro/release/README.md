# Release-build flows

These flows drive a real (Release) build of the app on the iOS simulator instead of Expo Go,
because background location only runs in a real build. Build it against the local e2e backend:

    EXPO_PUBLIC_API_URL=http://localhost:5075 npx expo run:ios --configuration Release --no-bundler

The local e2e backend must also serve its test controls on :5076 (end a sign-in, run the
presence sweep, read a driver's status and position). Run one flow with
`maestro test .maestro/release/<file>.yaml`.
