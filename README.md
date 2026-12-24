# Farasha · فراشة

Show the camera a peace sign ✌️. You vanish, and butterflies fly out of the place where you stood. Show it again and they fly back and put you together. It works in Discord, Zoom and every other program that can open a camera.

![A person shows a peace sign, breaks into butterflies, and the room behind is empty](docs/farasha.webp)

The person in this picture is the built-in drawn demo. With your own camera it is you.

- **A camera for other programs.** Pick it in a video call like any camera, and the others see you vanish. See [below](#use-it-in-discord-and-other-programs).
- **Runs on your computer only.** The app sends nothing to the internet and works without it.
- **Other moves**, if you turn them on in the settings: touch your finger with your thumb twice (a finger snap counts), close and open your hand twice, or clap twice.
- **Each butterfly starts as a piece of you**, cut from the picture, and turns into one of six species on the way out.
- **Hold a hand still while hidden** and a butterfly lands on your invisible finger.
- **Your own sound** when you vanish and when you come back: put it in `%LOCALAPPDATA%\Farasha` as `vanish.mp3`.
- **Record** an MP4 with sound, or take a photo. Both go to your Downloads folder.
- Arabic and English.

![The opening screen: six butterflies pinned in a collector's drawer](docs/drawer.png)

## Download for Windows

**[Download Farasha-windows.zip](https://github.com/SaiSkipper/farasha/releases/latest/download/Farasha-windows.zip)**,
extract it and start `Farasha.exe`. Python is not needed.
It needs Edge or Chrome, and OBS Studio to be a camera in other programs (see below).

The program is built from this code by [GitHub Actions](.github/workflows/release.yml), but it is not signed with a
paid certificate. Windows may warn about it, and Smart App Control refuses to start it. If so, use Python as below.

## Start it

You need Windows, macOS or Linux with Python 3.10 or newer, Edge or Chrome, and a camera.

```
git clone https://github.com/SaiSkipper/farasha
cd farasha
python -m farasha
```

There is nothing else to install. On Windows, this adds it to the Start Menu:

```
pip install .
python -m farasha --install-shortcut
```

The first time, the browser asks whether the app may use the camera.

Then:

1. **Put the camera somewhere it won't move** and step out of the picture until you hear the bells. The app has to see the empty room once to know what is behind you.
2. **Step back in** and show a peace sign for a moment, with your hand in view.

| Key | |
|---|---|
| Space | vanish or return without the move |
| R | start or stop recording |
| P | photo |
| Esc | close the settings |

No camera at hand? Choose "Watch without a camera" on the first screen.

## Use it in Discord and other programs

This part is for Windows. Windows only accepts a camera from a signed driver, so the app uses the one that comes with [OBS Studio](https://obsproject.com), which is free. Install OBS once; you never have to open it.

1. Open Farasha and start the camera. The window may stay behind others or be minimised.
2. In Discord, go to Settings, Voice & Video, and choose **OBS Virtual Camera**. In other programs, choose the same camera wherever they let you pick one.

The other people see you the right way round, also when your own picture is mirrored, and they don't see the buttons and notes. If a program was open while you installed OBS, restart it so that it finds the new camera. To stop being a camera, close the window or turn off "Camera for other programs" in the settings.

Friends can hear the vanishing sound too, if you have SteelSeries Sonar (part of SteelSeries GG): turn on "Friends hear the sound" in the settings, and choose **SteelSeries Sonar - Microphone** as the microphone in Discord. Discord's noise suppression may take the sound for noise; turn it off if they don't hear it.

## How it works

Everything runs in the page: plain JavaScript modules and WebGL 2, no framework and no build step. Two [MediaPipe](https://github.com/google-ai-edge/mediapipe) models, included here, find the person and the hands in every camera picture.

| File | Job |
|---|---|
| `js/gesture.js` | Decides from the hand points whether the move was made. Distances are measured in palm lengths, so it works near and far. |
| `js/room.js` | Learns the empty room and shows it where the person is. Parts it never saw are filled in from what surrounds them. |
| `js/light.js` | Cameras change their exposure when someone steps in, and people throw soft shadows. This measures how the light differs across the picture, so that the hidden person doesn't show as a paler shape. |
| `js/flight.js` | How the butterflies fly, land and come back. |
| `js/flock.js`, `js/wings.js` | Draw them: all wings are drawn by code, bend as they beat, and throw shadows on the room. |
| `js/feed.js`, `websocket.py`, `camera.py` | Turn the finished picture into the format cameras use, on the graphics card, and hand it to the virtual camera 30 times a second through shared memory. |
| `js/clock.js` | Keeps everything running while the window is minimised. |
| `js/sound.js` | Bells and wing noise, made on the spot, or your own `vanish.mp3`. |
| `server.py` | Hands these files to the window, and takes the finished picture from it for the virtual camera. It stores nothing, listens on this computer only, answers only to its own address, and stops when the window closes. |

## What it can't do

- **The camera has to stay still.** If it moves, the app notices and asks you to step out for two seconds.
- If you skip the empty-room step, the part of the room behind you is a guess and looks blurred.
- Large things you carry may stay visible: the model looks for people.
- It hides everyone in the picture, not one person of several.
- The virtual camera needs Windows and OBS, and sends 1280×720. While OBS itself uses its virtual camera, Farasha can't.
- It needs a graphics card or a fairly recent laptop to be smooth. On slow machines it lowers its resolution by itself.

## Tests

```
node --test tests/*.test.js            # moves, light and flight
python -m unittest discover -s tests   # the server and the virtual camera
```

## Licence

[MIT](LICENSE). The hand and person models and the font have their own licences: see [THIRD-PARTY.md](THIRD-PARTY.md).
