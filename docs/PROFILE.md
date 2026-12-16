# Robot profile (JSON)

A profile describes one robot. The app exports it (*Configure → Export profile*) and imports it into any ESP32 running this firmware (*Import profile*). Share yours in `profiles/` with a pull request.

```jsonc
{
  "perfil": 1,                       // format version
  "nome": "Braço Bot'n Roll 4-DOF",  // free text
  "placa": "esp32dev",               // PlatformIO board id (informative)
  "foto": "data:image/jpeg;base64,…",// optional, small JPEG (the app shrinks it to ≤ 70 KB)
  "atuadores": [                     // order = actuator number 1..N (max 12)
    { "id": 1, "nome": "Ombro", "tipo": "servo",   // only "servo" for now; planned: "motor_dc", "digital", "pwm"
      "canal": "gpio:13",            // generic channel: "gpio:N" today; "pca:0x40/3" (PCA9685) is reserved — this firmware refuses it
      "pino": 13,                    // same GPIO as a number (kept for simple tools); must be in the firmware's safe list (GET /info → safePins)
      "min": 20, "max": 150,         // allowed range, degrees, in the *logical* frame (after "inverter")
      "casa": 72,                    // home angle
      "inverter": false,             // true = "+" means the opposite physical direction
      "posFoto": { "x": 0.38, "y": 0.60 } }   // where the actuator is on the photo, 0..1 of width/height
  ],
  "controladores": [ { "tipo": "inclinacao" }, { "tipo": "juntas" }, { "tipo": "ik", "cadeia": "braco" } ],   // controllers this robot offers, first = default (see README)
  "cadeias": [                       // kinematic chains, used by the "ik" controller
    { "id": "braco", "tipo": "braco-4dof",
      "base": 3, "ombro": 1, "cotovelo": 4, "garra": 2,            // actuator numbers
      "segmentos": { "umero": 80, "antebraco": 80, "ponta": 55 },  // mm: upper arm, forearm, wrist→tip (gripper kept horizontal)
      "calibracao": { "ombro": { "zero": 0, "sinal": 1 }, "cotovelo": { "zero": 0, "sinal": 1 } } }
      // servo angle = zero + sinal * (θ1 | φ);  θ1 = elevation of the upper arm from horizontal, φ = elbow bend (0 = straight).
      // The defaults are placeholders: measure your arm (two poses are enough) and set zero/sinal.
      // "paralelogramo": true  -> the elbow servo sets the forearm's angle from horizontal (ψ = θ1 − φ), as on a MeArm.
      // With no chain, a 4-servo arm gets an automatic one (shoulder/elbow from the board's coupled limits, or by name), 80/80/55 mm.
      // The "ik" («Ponta») controller also respects the board's coupled limits (calib/acop, see README).
  ],
  "comando": {                       // remote control (Control tab)
    "layout": "2joysticks",
    "controlador": "inclinacao",     // active controller: "inclinacao" | "juntas" | "ik"
    "inclinacao": {                  // phone tilt (gyroscope) + left stick + two spring buttons; needs a secure context (https), see README
      "zonaMorta": 4,                // dead zone around the neutral, degrees (1–15)
      "anguloMax": 25,               // tilt that gives full speed, degrees (10–50)
      "inverterY": false, "inverterX": false,   // reverse forward/back, reverse sideways
      "mapeamento": [                // controlo: "tilt.y" (phone forward +) | "tilt.x" (phone right side down +) | "joyE.y" | "joyE.x"; always speed mode for tilt.*
        { "controlo": "tilt.y", "atuador": 1, "modo": "velocidade", "ganho": 1 },   // forward/back -> shoulder
        { "controlo": "tilt.x", "atuador": 3, "modo": "velocidade", "ganho": 1 },   // sideways     -> base
        { "controlo": "joyE.y", "atuador": 4, "modo": "velocidade", "ganho": 1 }    // left stick ↕ -> elbow (joyE.x is free)
      ],
      "botoes": [                    // the two spring buttons on the right
        { "controlo": "btnMais",  "atuador": 2, "modo": "velocidade", "ganho": 0.55, "rotulo": { "pt": "Abrir",  "en": "Open"  } },
        { "controlo": "btnMenos", "atuador": 2, "modo": "velocidade", "ganho": 0.55, "rotulo": { "pt": "Fechar", "en": "Close" } }
      ]
      // The neutral ("Zero") is NOT in the profile: it belongs to the phone and the moment, so it is set on the Control screen every time.
      // Without this block the 4-DOF arm uses exactly the mapping above (actuators 1 shoulder, 2 gripper, 3 base, 4 elbow).
    },
    "camadas": [                     // LAYERS: with more joints than stick axes, group them; switch layers on the pad (or LB/RB)
      { "nome": "Braço",
        "mapeamento": [              // sticks
          { "controlo": "joyE.x", "atuador": 3, "modo": "velocidade", "ganho": 1 }
          // controlo: joyE.x joyE.y joyD.x joyD.y   (E = left, D = right)
          // modo:     "velocidade" (deflection = speed, integrated in the firmware) | "posicao" (deflection = place in the range)
          // ganho:    0.25 … 2   (for "velocidade": share of the top speed)
        ],
        "botoes": [                  // spring (hold) buttons: motion lasts exactly as long as they are held
          { "controlo": "btnMais",  "atuador": 2, "modo": "velocidade", "ganho": 0.55, "rotulo": { "pt": "Abrir", "en": "Open" } },
          { "controlo": "btnMenos", "atuador": 2, "modo": "velocidade", "ganho": 0.55, "rotulo": { "pt": "Fechar", "en": "Close" } }
        ] }
    ]
    // Older/simple profiles may put "mapeamento" and "botoes" directly under "comando": they are read as a single layer.
  },
  "poses": [ { "nome": "Casa", "valores": [72, 95, 130, 58] } ],   // -1 = leave that actuator alone
  "sequencias": [ { "nome": "Arrumar", "repetir": false, "passos": [ { "pose": "Casa", "espera_ms": 800 } ] } ]
}
```

Notes
- Angles are logical. `inverter` mirrors the logical frame (`180 − angle` goes to the servo); the app keeps the *physical* range and positions unchanged when you toggle it.
- Importing replaces the robot's actuators, poses and sequences. Pins must be unique and allowed; the import is refused otherwise.
- `comando.camadas` (layers) belongs to the `juntas` controller; `comando.inclinacao` has its own mapping, so switching controller never rewrites the other one's.
- Max sizes on the ESP32: 12 actuators, 16 poses, 6 sequences × 12 steps, photo ≤ 70 KB, UI extras (name, points, `comando`, `cadeias`, `controladores`) ≤ 6 KB.
- Example with 8 servos and three layers: [`profiles/exemplo-8-servos.json`](../profiles/exemplo-8-servos.json) (`python3 mock/mock_server.py --profile profiles/exemplo-8-servos.json`).
- Example: [`profiles/botnroll-4dof.json`](../profiles/botnroll-4dof.json).
