![Logo](admin/display-eyes.png)
# ioBroker.display-eyes

[![NPM version](https://img.shields.io/npm/v/iobroker.display-eyes.svg)](https://www.npmjs.com/package/iobroker.display-eyes)
[![Downloads](https://img.shields.io/npm/dm/iobroker.display-eyes.svg)](https://www.npmjs.com/package/iobroker.display-eyes)
![Number of Installations](https://iobroker.live/badges/display-eyes-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/display-eyes-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.display-eyes.png?downloads=true)](https://nodei.co/npm/iobroker.display-eyes/)

**Tests:** ![Test and Release](https://github.com/ssbingo/ioBroker.display-eyes/workflows/Test%20and%20Release/badge.svg)

## Display Eyes adapter for ioBroker

Controls [Display-Augen](https://github.com/ssbingo/Display-Augen) devices: animated eyes on two round
GC9A01 displays driven by an ESP32 (Seeed XIAO ESP32-S3), built into decorative figures such as a reindeer,
a snowman or any other figure. The adapter talks to each device over its local HTTP API in your home network;
no cloud is involved.

Display-Augen is a modified, non-official version of the GlowEyes firmware by
[3DPrint My Idea](https://3dprintmyidea.fr). The firmware itself is licensed for non-commercial use only
(PolyForm Noncommercial 1.0.0); this adapter is a separate project under the MIT license and contains no
firmware code.

The adapter runs on Linux, Windows and macOS.

## Requirements

- A Display-Augen device connected to your home WiFi (set up in the device's own app).
- Firmware 1.9-da.12 or newer is recommended: it reports a fixed device id that the adapter uses for the
  object ids. With older firmware the adapter uses the device's host name instead.

## Configuration

| Setting | Description |
|---|---|
| Devices | One section per figure: a name and the address (IP address or host name, optionally with `:port`). The app of the device shows its address under *Settings*. |
| Polling interval | How often the status is read, 5–3600 s (default 10 s). Commands are sent immediately. |

### Low battery notification

Figures that run on a battery pack can report a low battery over adapters you already use. The choice is made
separately for every device, in its section of the settings:

| Setting | Description |
|---|---|
| Report low battery | Switches the notification on for this device. Battery measurement must be on in the figure's app. |
| Low below (V) | Threshold of the battery voltage, 3.0–4.2 V (default 3.5 V, suits a single LiPo cell). |
| Telegram instance | Sends a message with [telegram](https://github.com/iobroker-community-adapters/ioBroker.telegram); optionally only to some users (names separated by commas). |
| Sayit instance | Speaks the message with [sayit](https://github.com/ioBroker/ioBroker.sayit) (state `sayit.N.tts.text`). |
| Pushover instance | Sends the message with pushover (message and title). |
| Email instance | Sends an email with [email](https://github.com/iobroker-community-adapters/ioBroker.email); optional recipient, otherwise the one of the instance. |
| WhatsApp instance | Sends the message with [whatsapp-cmb](https://github.com/ioBroker/ioBroker.whatsapp-cmb); optional phone number. |
| Signal instance | Sends the message with signal-cmb. |
| Own message text | Optional text with the placeholders `{name}` and `{voltage}`. Empty = standard text in the system language. |
| Send test message | Sends a test message over the instances selected in this section (before saving, too). |

Every selected instance gets the message once when the battery becomes low: after two readings below the
threshold in a row. The warning is cleared when the voltage is 0.15 V above the threshold again (e.g. after
charging), and only then can a new message be sent. A restart of the adapter does not send the message again.
The state `sensors.battery_low` shows the low battery in ioBroker as well, also without any notification.

## Objects

For every device a device object `display-eyes.0.<id>` is created (`<id>` = last 6 hex digits of the MAC address).
States that a board does not support (motion sensor, battery, sound) are only created when the device offers them.

| Channel | States |
|---|---|
| `info` | `unreach`, `name`, `hostname`, `ip`, `firmware`, `board`, `fps`, `free_memory`, `mqtt_connected` |
| `eyes` | `on`, `brightness` (8–255), `color` (`#rrggbb`), `effect` (tint: brown, hazel, green, blue, grey, violet, pink, gold, black, rainbow) |
| `nose` | `on`, `brightness` (1–255), `color`, `effect` (steady, pulse, blink, twinkle, rainbow) |
| `animation` | `character` (calm, normal, lively), `style` (realistic, manga, chibi) |
| `figure` | `eye_position` (side, front), `lid_color`, `eyebrows` |
| `actions` | buttons `blink`, `wink`, `roll`, `nod` |
| `schedule` | `enabled` |
| `sensors` | `motion_sensor_enabled`, `battery_measurement_enabled`, `battery_voltage`, `battery_low` (set by the adapter, see *Low battery notification*) |
| `sound` | `enabled`, `gesture`, `mode`, `volume` (0–30), `pause` (s), `track`, `tracks`, button `play` |
| `firmware` | `latest_version`, `update_available`, buttons `check` and `install` |

Selections (`effect`, `character`, `gesture` …) list their values in the object (`common.states`).
Every command is confirmed with the value the device really uses (`ack: true`).

Motion events are not polled. If you need them instantly, switch on *ioBroker topics* in the device's app and use
the MQTT topics described in the [firmware documentation](https://github.com/ssbingo/Display-Augen/blob/main/docs/IOBROKER.md).

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### 0.2.0 (2027-01-01)
* (ssbingo) Low battery notification over telegram, sayit, pushover, email, whatsapp-cmb or signal-cmb, selectable for every device; new state `sensors.battery_low`
* (ssbingo) Settings: one section per device instead of a table
* (ssbingo) Deploy with Node.js 24

### 0.1.0 (2026-12-28)
* (ssbingo) Initial release: control Display-Augen figures (eyes, nose, animation, figure profile, gestures, schedule, sensors, sound on motion, firmware update) over their local HTTP API

## License
MIT License

Copyright (c) 2026 ssbingo <silvio.sternitzke@googlemail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.