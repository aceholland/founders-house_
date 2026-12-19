# Demo decisions

## Guide depth

| Option | Advantages | Constraints |
| --- | --- | --- |
| Small monocular MiDaS (LiteRT) | Single RGB camera, can run on most phones | Relative inverse depth requires scale calibration; an additional inference competes with object detection; relative depth limits distance/drop-off reliability. |
| ARCore Depth | Metric depth from camera motion, can incorporate a hardware depth sensor, same frame alignment with CPU camera image | Requires a Depth-supported device and installed Google Play Services for AR. Tracking can fail on textureless, reflective, dark or stationary scenes. |

**Selected: ARCore Depth (automatic)**. The demo targets a compatible mid-range Android phone prepared before airplane mode. It uses EfficientDet-Lite0 INT8 at a bounded processing cadence of at most 12.5 Hz and samples metric depth from the same frame. Target processing cadence is 10+ FPS with obstacle feedback within 500 ms. The status reports observed processed frames per second and processing milliseconds. Device-specific performance and end-to-end latency must be measured on the live phone.

On unsupported devices, sound and control can run, and the guide displays a depth-unavailable warning. No guessed metric distances are presented.

Depth sources: [ARCore Depth developer guide](https://developers.google.com/ar/develop/java/depth/developer-guide), [ARCore device list](https://developers.google.com/ar/devices), [MiDaS small](https://github.com/isl-org/MiDaS).

## Guide safety

Object bounding boxes use median depth samples. A small central depth grid adds unnamed obstacle candidates for objects outside the detector's vocabulary. Near/path hazards rank higher. The shield emits STOP for a sufficiently close hazard or multiple observed depth points below a tracked floor. This floor heuristic needs a calibrated waist-height pose and is experimental. It can miss kerbs, stairs and narrow obstacles. Guide Agent complements a cane and does not steer the user.

## Sound

YAMNet classifies 0.975-second mono windows with 50% overlap. Sirens and horns require high confidence, separation from wind classes, and two consecutive windows unless confidence is exceptionally high. Sensitivity changes thresholds inside bounded ranges. All thresholds are initial engineering choices and require validation with local traffic and wind recordings. Alerts expire after 2.2 seconds without a confirming window.

