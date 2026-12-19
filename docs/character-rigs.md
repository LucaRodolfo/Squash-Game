# Bageled character rig audit

Both characters use the same 52 anatomical keys. The important exception in the exports is the assignment of the index and middle chains on **both** hands. Reuse keys such as `RightIndexProximal` across characters. Never infer the finger from the raw number.

## Checking the rigs in game

After loading, press **F9** on the title screen, in the menu or during solo play. The two columns use the portrait models, so neither match skeleton is posed by the inspector. Solo play pauses and stays paused when you leave. The inspector is disabled in online rooms and matches.

| Key | Action |
| --- | --- |
| Tab | Switch between 9 joint checks and 41 moving demos |
| F9 / Shift+F9 | Next / previous item in the active list |
| Left / right arrows | Orbit both cameras in 22.5° steps |
| M | Switch anatomical side in joint checks or mirror the feed, service box or travel direction where applicable. Both players stay right-handed. |
| B | Compare a joint check with the bind pose |
| S | Switch playback between 1× and 0.25× |
| Space / . | Pause or resume / advance one 60 Hz frame and pause |
| C | Pause at impact on a successful stroke or serve |
| G | Toggle the moving grip close-up |
| R | Restart the current animation |
| Esc | Close the inspector |

The joint checks cover neutral A-pose, right grip, knee, elbow, forward raise, lateral raise, chest twist, index curl and thumb opposition. The readout shows the raw joint ID, angle and local axis XYZ. In neutral the fingers are at bind and the racket is hidden. Both models wear blue for comparison.

For a contact check, press **F9**, then **Tab** and **Shift+F9** five times to reach the underarm lob serve. Press **C**. Each readout measures the distance from the yellow ball to the center of the strings. The inspector omits the hit flash for clarity. Press **G** to check finger closure, **.** to step through the follow-through or **S** and **Space** to resume in slow motion.

## Source and game measurements

| Measurement | Boy | Girl |
| --- | --- | --- |
| Original in `Models With Fingers/` | `Meshy_AI_Blue_Court_Champion_20261219_character.glb` | `Meshy_AI_Stylized_Female_Squash_Player_20261219_animate.glb` |
| Game file in `public/models/` | `player_model_blue.web.glb` | `player_model_blue_female.web.glb` |
| Vertices in bind mesh | 28,496 | 23,810 |
| Bind bounding box, width × height × depth (m) | 0.991704 × 1.900000 × 0.362097 | 0.899412 × 1.900000 × 0.402833 |
| Source Y minimum / maximum (m) | −7.70e−9 / 1.89999998 | +4.98e−9 / 1.89999998 |
| Source left / right sole Y (m) | −7.70e−9 / +0.000346 | +4.98e−9 / +4.98e−9 |
| Source forward / up | +Z / +Y | +Z / +Y |
| Game forward / up | −Z / +Y | −Z / +Y |
| Game height (m) | 1.800000 | 1.800000 |
| Game left / right sole Y (mm, rounded) | 0.000 / +0.328 | 0.000 / 0.000 |
| Right grip center from wrist in palm basis (mm) | (−32, 96, 33) | (−30, 84, 25) |
| Original animation clips | 0 | 0 |

The floor measurement uses shoe vertices. The ankle pivots are about 141 mm above the source floor and the toe pivots are about 15 mm above it. Toe positions relative to ankles and the visible faces agree on forward. A parent transform yaws 180° around Y, scales uniformly by `1.8 / measuredHeight` (about 0.947368) and translates Y by `−minY × scale`. This leaves the boy's small sole asymmetry intact. The in-game check evaluates the skinned mesh in bind, before stance or breath offsets.

## Animation inventory

[MotionPreview](../src/render/motionPreview.ts) generates repeatable inputs and ball feeds for the same pose solver used in matches. The numbers below follow the F9 order.

| Demos | Group | Animations |
| --- | --- | --- |
| 1–4 | Ready and tracking | Ready stance, Recovery breathing, Ball tracking, Menu idle |
| 5–16 | Footwork | Walk, Run, Sprint, Diagonal turn, Strafe, Backpedal, Brake, Shuffle stance, Lateral shuffle, Boost cut, Split-step, Lunge and push off |
| 17–25 | Drives and volleys | Forehand preparation, Backhand preparation, Forehand rail, Backhand rail, Running drive, Shuffle backhand, Backpedal volley, Forehand volley, Backhand volley |
| 26–33 | Specialty shots and recovery | Soft drop, Low pickup, Lunge return, Lob, Boast, Overhead smash, Late reach, Miss and recover |
| 34–37 | Serves | Standard serve, Short serve, Power serve, Underarm lob serve |
| 38–41 | Celebrations | Fist pump, Racket twirl, Racket flip and catch, Bow |

### How the layers work

- [CharacterRig](../src/render/characterRig.ts) converts rotations to the local bind frame and writes `restQuat * deltaQuat`. The two meshes share anatomical keys, with separate palm and finger calibrations. The racket hand tightens on contact and releases for the flip. The off hand curls on sprints, spreads for balance, opens on the toss and closes for the fist pump.
- [Locomotion](../src/render/locomotion.ts) and [ModelAvatar](../src/render/modelAvatar.ts) drive facing, forward lean, hip sway, weight transfer, acceleration and the recovery push. The retargeted Walking and Running tracks supply a small amount of pelvic travel and leg roll. A continuous stride drives the feet through plant, toe-off, knee lift and landing. Two-bone leg IK aligns each knee with its foot. World-space anchors give way during pivots and wide reaches. The boost and brake use the same plant cues as the shoe effects and squeak.
- The receiver split-steps at the opponent's strike. Lower-body stance and push-off continue under the upper-body swing. Neck and head share damped ball tracking, limited to about 60° either side, 22° down and 34° up. Neither rig has separate eye joints. The menu portrait uses ready breathing and a gentle turn.
- [Stroke](../src/render/stroke.ts) coils the shoulders during hold and starts the turn at the hips. On release the simulation predicts the reachable contact, including bounces. The hit event fixes the actual point for the racket, ball, audio and effects. The wrist can roll around the axis to the strings without shifting the contact center. Late contacts get their own follow-through. A miss finishes on the predicted path and recovers to guard.
- Straight drives, rails and crosscourts share the forehand or backhand chain. Height and reach adjust the shoulder, crouch, overhead extension and support step. Volleys shorten the finish, drops cushion the ball, lobs lift, boasts sweep laterally and smashes finish down. The free arm counters the stroke and extends back on lunges.
- Both service boxes use an open-palm toss. Release locks the selected aim and power. Contact follows after 375 ms for standard, short and power serves or 250 ms for an underarm lob. The receiving player can move during the toss.
- [Celebrations](../src/render/celebration.ts) animate weight shifts, fingers and gaze through the pump, twirl, airborne flip and catch, and bow. The existing triggers cover a winning serve or first return, rallies over 20 hits with a three-point cooldown, and game or match wins. Interruption restores the racket socket.
- Players, bots, tutorial feeds, replays, service resets and [fallback figures](../src/render/avatar.ts) share the animator. [Motion clocks](../src/sim/motion.ts) advance on simulation time. [Online poses](../src/sim/online.ts) and [replays](../src/render/replay.ts) carry stride, breathing, split, brake, lunge direction, contact prediction, delivery and toss. Hit events carry the impact point and volley or service variant. A shortest-arc phase correction smooths remote stride updates.

## Exact hierarchy of both source rigs

Both files have the same named parent links. Read the indented key column as the hierarchy and the other two columns as the exact source node names. The armature is the common parent of the skin mesh and hip bone. Each hand has five independent three-joint chains. The girl's anatomical index and middle chains exchange IDs relative to the boy's. The swap follows their positions along the palm, from the thumb toward the pinky. Rest rotations and hand dimensions also differ.

```text
Anatomical key (indented by parent)           Boy        Girl
SmartRigArmature
  Mesh_0  (skinned mesh)
  Hips                                        Bone_000   Bone_000
    Spine                                     Bone_003   Bone_003
      Spine1                                  Bone_002   Bone_002
        Spine2                                Bone_001   Bone_001
          Neck                                Bone_021   Bone_021
            Head                              Bone_020   Bone_020
          RightShoulder                       Bone_015   Bone_015
            RightArm                          Bone_014   Bone_014
              RightForeArm                    Bone_013   Bone_013
                RightHand                     Bone_012   Bone_012
                  RightThumbProximal          Bone_036   Bone_036
                    RightThumbIntermediate    Bone_035   Bone_035
                      RightThumbDistal        Bone_034   Bone_034
                  RightIndexProximal          Bone_024   Bone_027
                    RightIndexIntermediate    Bone_023   Bone_026
                      RightIndexDistal        Bone_022   Bone_025
                  RightMiddleProximal         Bone_027   Bone_024
                    RightMiddleIntermediate   Bone_026   Bone_023
                      RightMiddleDistal       Bone_025   Bone_022
                  RightRingProximal           Bone_030   Bone_030
                    RightRingIntermediate     Bone_029   Bone_029
                      RightRingDistal         Bone_028   Bone_028
                  RightPinkyProximal          Bone_033   Bone_033
                    RightPinkyIntermediate    Bone_032   Bone_032
                      RightPinkyDistal        Bone_031   Bone_031
          LeftShoulder                        Bone_019   Bone_019
            LeftArm                           Bone_018   Bone_018
              LeftForeArm                     Bone_017   Bone_017
                LeftHand                      Bone_016   Bone_016
                  LeftThumbProximal           Bone_051   Bone_051
                    LeftThumbIntermediate     Bone_050   Bone_050
                      LeftThumbDistal         Bone_049   Bone_049
                  LeftIndexProximal           Bone_039   Bone_042
                    LeftIndexIntermediate     Bone_038   Bone_041
                      LeftIndexDistal         Bone_037   Bone_040
                  LeftMiddleProximal          Bone_042   Bone_039
                    LeftMiddleIntermediate    Bone_041   Bone_038
                      LeftMiddleDistal        Bone_040   Bone_037
                  LeftRingProximal            Bone_045   Bone_045
                    LeftRingIntermediate      Bone_044   Bone_044
                      LeftRingDistal          Bone_043   Bone_043
                  LeftPinkyProximal           Bone_048   Bone_048
                    LeftPinkyIntermediate     Bone_047   Bone_047
                      LeftPinkyDistal         Bone_046   Bone_046
    RightUpLeg                                Bone_011   Bone_011
      RightLeg                                Bone_010   Bone_010
        RightFoot                             Bone_009   Bone_009
          RightToeBase                        Bone_008   Bone_008
    LeftUpLeg                                 Bone_007   Bone_007
      LeftLeg                                 Bone_006   Bone_006
        LeftFoot                              Bone_005   Bone_005
          LeftToeBase                         Bone_004   Bone_004
```

## Bind rotations and local bend axes

[rigMap.ts](../src/render/rigMap.ts) resolves those keys. [CharacterRig](../src/render/characterRig.ts) captures the local rest quaternion and position, plus the neutral world rotation and point, for every joint on each clone. Apply a local rotation as `q = qBind × qDelta`. Convert a player-space direction with the inverse neutral world orientation of the bone. For animated parents, the IK solver converts world deltas through the current parent frame. The gait conversion changes basis on each donor's bind-relative rotation and transfers only the hip translation. It preserves the new bone lengths.

The following are positive right-handed rotations around **bone-local unit axes**, rounded to three decimals. The values are isolated test angles in degrees. The joint column gives boy / girl where IDs differ. The chest test rotates the upper spine alone. In a live stroke all three share the turn.

| Motion | Joint | Degrees | Boy local XYZ | Girl local XYZ |
| --- | --- | ---: | --- | --- |
| Right knee back | `Bone_010` | 68 | `0.992, 0.000, -0.128` | `0.990, 0.000, -0.139` |
| Left knee back | `Bone_006` | 68 | `0.992, 0.000, 0.128` | `0.990, 0.000, 0.139` |
| Right elbow in and forward | `Bone_013` | 82 | `-0.994, 0.000, 0.107` | `-0.992, 0.000, 0.125` |
| Left elbow in and forward | `Bone_017` | 82 | `-0.994, 0.000, -0.107` | `-0.992, 0.000, -0.125` |
| Right arm forward | `Bone_014` | 78 | `-0.877, 0.000, 0.481` | `-0.881, 0.000, 0.472` |
| Left arm forward | `Bone_018` | 78 | `-0.877, 0.000, -0.481` | `-0.881, 0.000, -0.472` |
| Right arm out | `Bone_014` | 57 | `0.481, 0.000, 0.877` | `0.472, 0.031, 0.881` |
| Left arm out | `Bone_018` | 57 | `0.481, 0.000, -0.877` | `0.472, -0.031, -0.881` |
| Chest twist | `Bone_001` | 32 | `0.391, 0.881, 0.267` | `0.354, 0.906, 0.233` |
| Right index curl | `Bone_024` / `Bone_027` | 55 | `-0.406, 0.000, -0.914` | `-0.175, 0.000, -0.985` |
| Left index curl | `Bone_039` / `Bone_042` | 55 | `-0.252, 0.000, 0.968` | `-0.325, 0.000, 0.946` |
| Right thumb opposition | `Bone_036` | 38 | `0.375, 0.000, -0.927` | `0.173, 0.000, -0.985` |
| Left thumb opposition | `Bone_051` | 38 | `0.235, 0.000, 0.972` | `0.197, 0.000, 0.980` |

Checks on the actual joints in the normalized player frame (+X right, +Y up, −Z forward) found the ankle traveled 0.390 m back on the boy and 0.399 m on the girl. Elbow flexion brought the wrist 0.203 m / 0.229 m inward and 0.150 m / 0.188 m forward. The forward raise moved the elbow toward −Z. The lateral raise moved it out and up. Positive chest twist carried the right shoulder forward and the left shoulder back. Index and thumb tests moved the next joint toward the palm on each side. Use the full triplets for these bones, especially the rolled spine and shoulders.

## Racket and finger calibration

The socket is a child of `RightHand` (`Bone_012`). Its +Z runs from pinky toward index along the handle, +Y points down the palm and +X completes the frame. The offset table above is in that frame after scaling. The hand solver wraps fixed-length phalanges around the approximately 16 mm grip radius, allows for pad thickness, separates the index and brings the thumb across below it. The source skins transferred some motion across neighboring fingers. The game-file generator isolates digit surfaces below the webbing, blends the corrected weights into the palm, and leaves the source files and topology intact.

The axes below come from the local bind-to-closed rotations with each parent already posed. Angles are rounded to a degree. Rows starting with `Left` describe the closed target for a fist pump. In ordinary play the **left hand** uses smaller rotations about those axes, in proximal / intermediate / distal order. Thumb 7° / 9° / 8°, index 13° / 17° / 9°, middle 15° / 19° / 9°, ring 17° / 21° / 9°, pinky 19° / 23° / 9°.

| Joint | Boy local XYZ | ° | Girl local XYZ | ° |
| --- | --- | ---: | --- | ---: |
| RightThumbProximal | `0.375, 0.000, -0.927` | 43 | `0.173, 0.000, -0.985` | 61 |
| RightThumbIntermediate | `-0.035, 0.000, 0.999` | 43 | `0.443, 0.000, 0.896` | 51 |
| RightThumbDistal | `0.718, 0.000, 0.696` | 55 | `0.913, 0.000, 0.407` | 52 |
| RightIndexProximal | `-0.406, 0.000, -0.914` | 53 | `-0.175, 0.000, -0.985` | 39 |
| RightIndexIntermediate | `0.135, 0.000, -0.991` | 33 | `-0.513, 0.000, -0.859` | 70 |
| RightIndexDistal | `-0.332, 0.000, -0.943` | 52 | `-0.686, 0.000, -0.727` | 28 |
| RightMiddleProximal | `-0.114, 0.000, -0.993` | 50 | `-0.035, 0.000, -0.999` | 59 |
| RightMiddleIntermediate | `0.151, 0.000, -0.988` | 38 | `0.309, 0.000, -0.951` | 36 |
| RightMiddleDistal | `-0.286, 0.000, -0.958` | 51 | `0.292, 0.000, -0.956` | 60 |
| RightRingProximal | `-0.001, 0.000, -1.000` | 42 | `0.155, 0.000, -0.988` | 65 |
| RightRingIntermediate | `0.352, 0.000, -0.936` | 39 | `-0.411, 0.000, -0.912` | 40 |
| RightRingDistal | `-0.009, 0.000, -1.000` | 51 | `-0.007, 0.000, -1.000` | 64 |
| RightPinkyProximal | `-0.003, 0.000, -1.000` | 39 | `-0.203, 0.000, -0.979` | 59 |
| RightPinkyIntermediate | `0.643, 0.000, -0.766` | 32 | `0.400, 0.000, -0.916` | 18 |
| RightPinkyDistal | `0.253, 0.000, -0.968` | 54 | `0.375, 0.000, -0.927` | 56 |
| LeftThumbProximal | `0.235, 0.000, 0.972` | 32 | `0.197, 0.000, 0.980` | 70 |
| LeftThumbIntermediate | `0.153, 0.000, -0.988` | 38 | `0.291, 0.000, -0.957` | 61 |
| LeftThumbDistal | `0.756, 0.000, -0.654` | 55 | `0.921, 0.000, -0.389` | 52 |
| LeftIndexProximal | `-0.252, 0.000, 0.968` | 40 | `-0.325, 0.000, 0.946` | 36 |
| LeftIndexIntermediate | `-0.307, 0.000, 0.952` | 40 | `-0.444, 0.000, 0.896` | 71 |
| LeftIndexDistal | `-0.350, 0.000, 0.937` | 51 | `-0.572, 0.000, 0.820` | 38 |
| LeftMiddleProximal | `-0.184, 0.000, 0.983` | 48 | `-0.134, 0.000, 0.991` | 62 |
| LeftMiddleIntermediate | `-0.280, 0.000, 0.960` | 43 | `0.050, 0.000, 0.999` | 49 |
| LeftMiddleDistal | `-0.299, 0.000, 0.954` | 50 | `0.024, 0.000, 1.000` | 58 |
| LeftRingProximal | `-0.098, 0.000, 0.995` | 42 | `0.100, 0.000, 0.995` | 66 |
| LeftRingIntermediate | `0.256, 0.000, 0.967` | 39 | `-0.361, 0.000, 0.932` | 39 |
| LeftRingDistal | `-0.108, 0.000, 0.994` | 51 | `0.061, 0.000, 0.998` | 64 |
| LeftPinkyProximal | `-0.098, 0.000, 0.995` | 42 | `-0.298, 0.000, 0.955` | 56 |
| LeftPinkyIntermediate | `0.600, 0.000, 0.800` | 27 | `0.463, 0.000, 0.887` | 19 |
| LeftPinkyDistal | `0.178, 0.000, 0.984` | 54 | `0.395, 0.000, 0.919` | 56 |

## Racket and strings

Run `node tools/web-racket.mjs` to rebuild `public/models/racket.web.glb` from the FBX and albedo in `New Racket/`. The converter reads the FBX in mesh space before the parent’s 100× unit scale. Its local bounds are (−0.150146, −0.499756, −0.026611) to (+0.150146, +0.499756, +0.026611). The head points along +Y and the string plane is Z = 0. On the central longitudinal axis the bridge and crown meet the opening at Y = 0.066588 and 0.488558. The game rotates the tip toward −Y and puts the center at (0, −0.47, 0) metres in grip space.

The converter casts rays from inside the opening to fit each end of all 14 mains and 18 crosses. The first wall stops the strings above the throat. Each 2.7 mm string terminates 0.45 mm inside the rim to avoid daylight gaps. The 32 strings share one mesh and one unlit material. The frame owns that mesh, so the socket, wrist and racket tricks move them together. The inspector’s yellow contact marker uses the same center.

## Reproducing the checks

- Run `node tools/web-models.mjs` with Node 22.18+ and Edge or Playwright Chromium to regenerate both game files. This reads the original artist exports above and the old `public/models/player_model_blue.glb` and `player_model_blue_female.glb` gait donors. Keep those sources for subsequent builds.
- Both desktop and browser load the generated files. They keep the skinned geometry, inverse bind matrices, a single WebP albedo and the retargeted cycles. The existing cel shader handles lighting and kit color. P1 wears blue and P2 red, including same-character online matches. A fresh P1 defaults to the boy. The local opponent uses the opposite character and a fresh online guest defaults to the girl. Explicit selections persist.
- Run `node e2e/animation.mjs` to check both GLBs, socket, grip, foot support, strokes, wrist stability, celebrations, the complete preview library and live bot rallies. Run `npm run build` before `node e2e/footwork.mjs` for desktop direction changes or `node e2e/online.mjs 40 21` for a two-client match with 40 ms of added guest delay. Use [the F9 preview](../src/render/rigPreview.ts) for the visual pass.
