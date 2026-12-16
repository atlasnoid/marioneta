/* Braço control UI — vanilla JS, no dependencies. Talks to the ESP32 over plain HTTP:
 *   GET /api/state        -> full state (JSON)
 *   GET /c?q=<command>    -> same command lines as the serial port / TCP :23
 */
(() => {
'use strict';

/* ---------------- i18n ---------------- */
const I18N = {
  pt: {
    tabMove: 'Mover', tabPoses: 'Poses', stopAll: 'Soltar tudo',
    online: 'Online', offline: 'Offline', connecting: 'A ligar…',
    offlineNote: '<b>Sem ligação ao braço.</b> Liga o telemóvel ao Wi-Fi «Braco» e abre 192.168.4.1.',
    speed: 'Velocidade', slow: 'Lento', normal: 'Normal', fast: 'Rápido', instant: 'Salto',
    speedTxt: '{ms} ms por grau', speedJump: 'sem suavização',
    servoN: 'Servo {n}', rename: 'Mudar o nome',
    holding: 'Ativo', loose: 'Solto',
    looseNote: 'Solto. O primeiro movimento salta logo para o ângulo escolhido.',
    release: 'Soltar', goHome: 'Casa', calibrate: 'Mais opções', moreTg: 'Mais', moreBack: 'Voltar',
    allowed: 'Intervalo permitido', minHere: 'Mínimo aqui', maxHere: 'Máximo aqui',
    reset: 'Apagar pontos e limites', setHome: 'Casa aqui', homeAt: 'Casa em {a}°',
    invert: 'Inverter sentido', invertHint: 'Para o «+» ser sempre subir ou abrir.',
    flip: 'Trocar sentido', flipToast: 'Sentido trocado. O servo não se mexeu: o ângulo passa de {from}° para {to}° e «{a}» agora vai para o outro lado.',
    limNow: 'Limites {mn}°–{mx}°', limFull: 'Sem limites (0°–180°)', dirFlipped: 'sentido trocado', limResetShort: 'Repor 0–180', limReset: 'Repor limites (0–180)', limResetDone: 'Limites de {n} repostos: {mn}°–{mx}°', calResetShort: 'Repor {mn}–{mx}', calReset: 'Repor limites da calibração ({mn}–{mx})', calNow: 'calibrado {mn}°–{mx}°', flipHint: 'Se «{a}» mexe para o lado errado, troca o sentido.',
    confirm: 'Confirmar', cancel: 'Cancelar',
    cMin: 'Mínimo de {n} passa a {a}°. Não vai descer abaixo disto.',
    cMax: 'Máximo de {n} passa a {a}°. Não vai subir acima disto.',
    cReset: 'Apagar os pontos e os limites de {n}? Fica livre de 0° a 180°, sem proteção.',
    cHome: 'Casa de {n} passa a {a}°.',
    errMinMax: 'O mínimo tem de ser menor que o máximo.',
    okMin: 'Mínimo de {n}: {a}°', okMax: 'Máximo de {n}: {a}°', okReset: 'Limites de {n} repostos',
    okHome: 'Casa de {n}: {a}°', okInv: '{n}: sentido {s}', inverted: 'invertido', normalDir: 'normal',
    released: 'Tudo solto', releasedOne: '{n} solto',
    savePoseH: 'Guardar a posição atual',
    savePoseHint: 'Grava onde estão os servos ativos. Os soltos ficam de fora.',
    save: 'Guardar', posesH: 'Poses', seqH: 'Sequências',
    posePh: 'Nome da pose', poseDefault: 'Pose {n}',
    noPoses: 'Ainda sem poses. Põe o braço onde queres, dá-lhe um nome e carrega em Guardar.',
    noSeqs: 'Ainda sem sequências. Cria uma com duas ou mais poses.',
    go: 'Ir', del: 'Apagar', sure: 'Apagar?', play: 'Tocar', stop: 'Parar', edit: 'Editar',
    newSeq: 'Nova sequência', editSeq: 'Editar sequência', seqName: 'Nome da sequência',
    addStep: 'Juntar passo', loop: 'Repetir sem parar', seqSave: 'Guardar sequência',
    holdFor: 'espera {s} s', needPoses: 'Guarda primeiro pelo menos uma pose.',
    stepOf: 'passo {a} de {b}', running: 'A tocar', steps: '{n} passos',
    savedPose: 'Pose «{n}» guardada', savedSeq: 'Sequência «{n}» guardada',
    poseFull: 'Memória de poses cheia.', needActive: 'Nenhum servo ativo para guardar.',
    seqNeed2: 'Junta pelo menos um passo.',
    names: ['Ombro', 'Garra', 'Base', 'Cotovelo'],
    allowedShort: 'permitido', invTag: 'invertido',
    tabPad: 'Comando', padBack: 'Sair', padLoose: 'Servos soltos',
    padHome: 'Casa', gripOpen: 'Abrir', gripClose: 'Fechar', gripper: 'Garra', fullscreen: 'Ecrã cheio',
    padHint: 'Esquerda: base e ombro · Direita: cotovelo', fav: 'Atalho no Comando', gamepad: 'Comando de consola ligado',
    cfgTitle: 'Configurar robô', cfgRobot: 'Robô', cfgName: 'Nome do robô', cfgNamePh: 'ex.: Braço da oficina',
    cfgActCount: '{n} de {max} atuadores', cfgPhoto: 'Foto', cfgPhotoEmpty: 'Sem foto. Carrega uma foto do robô e toca nela para marcar onde fica cada atuador. No ecrã Mover, tocas no ponto para escolher o servo.',
    cfgLoadPhoto: 'Carregar foto', cfgChangePhoto: 'Trocar foto', cfgRemovePhoto: 'Remover foto', cfgClearDot: 'Limpar ponto',
    cfgPlace: 'Toca na foto para marcar o {n} · {name}', cfgPhotoWork: 'A preparar a foto…', cfgPhotoBig: 'A foto é demasiado grande para a memória da ESP32.', cfgPhotoOk: 'Foto guardada no robô', cfgPhotoFail: 'Não consegui ler essa foto.',
    cfgActs: 'Atuadores', cfgEmptyActs: 'Sem atuadores. Adiciona o primeiro e escolhe o pino onde o ligaste.', cfgAdd: 'Adicionar atuador', cfgRemove: 'Remover', cfgRemoveSure: 'Remover?', cfgRemoved: 'Atuador removido (todos os servos ficaram soltos)',
    cfgMaxActs: 'Número máximo de atuadores atingido.', cfgTestHint: 'Os botões − e + testam o servo: ligam-no e saltam para o ângulo.',
    cfgPickAdd: 'Escolhe o pino do novo atuador', cfgPickChange: 'Escolhe o novo pino de {name}', cfgPinFree: 'livre', cfgPinUsed: 'em uso', cfgPinBad: 'não permitido', cfgPinSet: 'Pino {g} ligado',
    cfgPinTaken: 'GPIO {g} já é usado por {n}.', cfgBadWhy: 'GPIO {g} não serve: {why}.',
    why_boot: 'pino de arranque da ESP32', why_flash: 'liga à memória flash', why_input: 'só tem entrada', why_uart: 'usado pela USB/série',
    cfgProfile: 'Perfil do robô', cfgProfileHint: 'O perfil (atuadores, pinos, limites, poses, mapeamento do comando e foto) é um ficheiro JSON que podes guardar, partilhar e importar noutra ESP32.',
    cfgExport: 'Exportar perfil', cfgImport: 'Importar perfil', cfgImportAsk: 'Importar «{name}» ({n} atuadores)? Substitui os atuadores, poses e sequências atuais.',
    cfgImporting: 'A importar…', cfgImportOk: 'Perfil importado: {n} atuadores', cfgImportBad: 'Esse ficheiro não é um perfil válido.', cfgImportPins: 'O perfil usa pinos que esta ESP32 não aceita (ou repetidos).', cfgImportFail: 'Falhou:',
    cfgExportCode: 'Exportar código', cfgCopy: 'Copiar', cfgDownload: 'Descarregar', cfgCopied: 'Copiado', cfgCopyManual: 'Seleciona e copia (Ctrl+C)',
    padMap: 'Mapeamento', mapTitle: 'Mapeamento do comando', mapHint: 'Escolhe que atuador cada controlo mexe, como (velocidade ou posição) e com que ganho. O ganho é a velocidade máxima: 1× = a do robô, 0,5× = metade.', mapNone: '— nenhum —', mapSpeed: 'Velocidade', mapPos: 'Posição', mapDone: 'Concluído',
    ctl_joyE_x: 'Joystick esquerdo ↔', ctl_joyE_y: 'Joystick esquerdo ↕', ctl_joyD_x: 'Joystick direito ↔', ctl_joyD_y: 'Joystick direito ↕', ctl_btnMais: 'Botão + (segurar)', ctl_btnMenos: 'Botão − (segurar)',
    layerN: 'Camada {n}', ikReach: 'Alcance', ikHeight: 'Altura', ctrl_toque: 'Toque', ctrl_juntas: 'Juntas', ctrl_ik: 'Ponta (cartesiano)',
    mapController: 'Controlador', mapLayers: 'Camadas (uma por grupo de juntas)', mapLayerName: 'Nome da camada', mapRemoveLayer: 'Remover camada',
    mapIkNote: 'O joystick mexe a ponta: esquerdo ↕ alcance, direito ↕ altura; ↔ roda a base. Segmentos do perfil: {l1} mm e {l2} mm. Calibra «calibracao» no perfil (ver docs/PROFILE.md).',
    cfgImportPca: 'Este firmware ainda não tem PCA9685 (canais «pca:…»). Só pinos GPIO.', cfgChannel: 'Canal',
    tiltZero: 'Zerar', tiltEnable: 'Ativar inclinação', tiltCenter: 'Centrar',
    tiltInsecure: 'A inclinação precisa de uma ligação segura (https). O joystick e os botões funcionam.',
    tiltOpenSecure: 'Abrir a versão segura (https)',
    tiltInsecureHint: 'Abre o robô por https (README: «Inclinação e HTTPS») ou usa o joystick.',
    tiltPerm: 'Toca em «Ativar inclinação» e autoriza o acesso ao movimento do telemóvel.',
    tiltInit: 'A ler o sensor…',
    tiltSim: 'Sem sensor neste dispositivo. Arrasta a bolha para simular a inclinação.',
    tiltStale: 'O sensor deixou de responder: braço parado.',
    tiltRest: 'Telemóvel na horizontal: braço em repouso.',
    tiltNeedZero: 'Segura o telemóvel como te for cómodo e carrega em Zerar.',
    tiltWait: 'Volta à posição neutra (bolha ao centro) para continuar.',
    tiltOffline: 'Sem ligação ao braço: parado. Volta ao neutro quando a ligação voltar.',
    tiltOn: 'Inclinação ativa. O braço mexe enquanto inclinas.',
    tiltDenied: 'Sem autorização para ler a inclinação. Ativa-a nas definições do Safari.',
    tiltNoData: 'O telemóvel ainda não enviou a inclinação.',
    tiltTooFlat: 'Inclina mais o telemóvel (pelo menos {n}° da horizontal) antes de zerar.',
    tiltZeroed: 'Posição neutra definida', tiltLevel: 'Nível: inclinação do telemóvel',
    ctl_tilt_y: 'Inclinar frente/trás ↕', ctl_tilt_x: 'Inclinar para os lados ↔', ctrl_inclinacao: 'Inclinação',
    tiltSettings: 'Inclinação', tilt_zonaMorta: 'Zona morta', tilt_anguloMax: 'Inclinação para a velocidade máxima',
    tiltInvY: 'Inverter frente/trás', tiltInvX: 'Inverter lados',
    tiltZeroHint: 'Zerar define a posição neutra do telemóvel (por exemplo, segurado a 30°). Com o telemóvel na horizontal, a inclinação fica em repouso e o braço pára.',
    cfgLook: 'Aspeto', themeDark: 'Escuro', themeLight: 'Claro',
    aboutLine: 'Marioneta, by Atlas Noid. App e firmware abertos (MIT) para controlar robôs de servos a partir de um perfil.',
    lblMenos: 'Menos', lblMais: 'Mais', upTo: 'até {a}°', atLimit: 'no limite',
    coach: 'Arrasta a bolinha no arco ou segura os botões.',
    limits: 'Limites', setLimits: 'Definir limites', lockedTitle: 'Limites bloqueados. Toca para desbloquear as bandeiras.', unlockedTitle: 'Bandeiras desbloqueadas. Toca para bloquear.',
    unlockedToast: 'Desbloqueado: arrasta as bandeiras no arco', lockedToast: 'Limites bloqueados', flagMin: 'Limite mínimo', flagMax: 'Limite máximo',
    nolim: 'Este servo ainda não tem limites.', nolimGo: 'Definir agora',
    wizStep: 'Passo {n} de 3',
    wiz1T: 'Uma ponta', wiz1: 'Leva o servo {name} a uma ponta do movimento (o mais longe onde é seguro). Segura um botão para mexer, toca para andar 1°.', wiz1Btn: 'Guardar ponto · {a}°',
    wiz2T: 'A outra ponta', wiz2: 'Agora leva o servo {name} à outra ponta. A app ordena sozinha o mínimo e o máximo.', wiz2Btn: 'Guardar ponto · {a}°', errLimDiff: 'As duas pontas têm de ficar a pelo menos 5° uma da outra.',
    wiz3T: 'Pronto', wiz3: 'O servo {name} nunca sai de {mn}° a {mx}°, nem com os botões, o arco, o joystick ou a inclinação. Se quiseres, guarda pontos no meio (ex.: «Pegar copo»).',
    wizDone: 'Concluir', wizMid: 'Ponto no meio', wizCancel: 'Cancelar e manter os anteriores',
    wizSlow: 'Durante o assistente o servo pode ir de {mn}° a {mx}°, devagar. Pára antes de forçar.',
    wizSaved: 'Limites de {n}: {mn}°–{mx}°', wizCanceled: 'Limites anteriores repostos',
    ptsH: 'Pontos', ptsHint: 'toca para ir · segura para editar', ptsAdd: 'Guardar ponto aqui', ptsNew: 'Novo ponto', ptsEdit: 'Editar ponto', ptsName: 'Nome do ponto', ptsSaveAt: 'Guardar · {a}°', ptsHere: 'Atualizar para {a}°', ptsDel: 'Apagar ponto', ptsCmd: 'Mostrar no Comando', ptsSaved: 'Ponto «{n}»: {a}°', ptsGone: 'Ponto apagado', ptsFull: 'No máximo 4 pontos por servo.', ptsOut: 'fora dos limites', ptsGo: 'A ir para «{n}» ({a}°)', ptsSpeed: 'Velocidade dos pontos', ptsSpNormal: 'Normal', ptsSpFast: 'Rápida', ptsSpJump: 'Imediata', ptsDefault: 'Ponto {n}', ptsCancel: 'Cancelar',
    ptsDup: 'Já existe um ponto aí.', ptsMin2: 'Cada servo precisa de pelo menos 2 pontos (são os limites).', ptsLoose: 'O servo está solto: mexe-o primeiro.', ptsIsLimit: 'Este ponto é um limite do servo: nada o ultrapassa.', ptsSaveName: 'Guardar nome', ptsMax: 'Máximo de pontos por servo',
    ptsWiden: 'Isto alarga o limite de {a}° para {b}°.', ptsWidenBoth: 'Isto alarga o limite mínimo de {a}° para {b}° e o máximo de {c2}° para {d}°.', ptsWidenOk: 'Alargar e guardar',
    padPts: 'Pontos', photoTitle: 'Foto do robô', photoSub: 'toca num ponto para escolher o servo', limRange: '{mn}° – {mx}°',
    acopLine: 'Limitado pelo ombro: {mn}–{mx}°', acopH: 'Cotovelo por ombro', acopHint: 'Neste braço (tipo MeArm) o cotovelo só pode ir até certo ponto, conforme o ombro. Graus da calibração; entre pontos a placa interpola.',
    acopShoulder: 'Ombro', acopElbow: 'Cotovelo', acopMeasure: 'Medir aqui', acopSave: 'Guardar tabela', acopReset: 'Repor a tabela medida', acopDel: 'Apagar ponto',
    acopPause: 'Suspender a tabela enquanto meço', acopPauseHint: 'Até desligares isto ou a placa reiniciar. Os limites da calibração continuam.',
    acopSaved: 'Tabela guardada na placa', acopMeasured: 'Ombro {o}°: cotovelo {mn}–{mx}° ({e} medido)', acopEdgeMin: 'mínimo', acopEdgeMax: 'máximo',
    acopFull: 'A tabela já tem 8 pontos.', acopBad: 'Valores inválidos: 0–180, mínimo ≤ máximo, sem ombros repetidos.', acopLoose: 'Mexe primeiro o ombro e o cotovelo (estão soltos).',
    acopOff: 'Sem tabela: o cotovelo não depende do ombro.', acopNow: 'Agora: ombro {o}° → cotovelo {mn}–{mx}°', acopPaused: 'Tabela suspensa: cuidado, só a calibração protege o braço.',
    toggleLang: 'PT'
  },
  en: {
    tabMove: 'Move', tabPoses: 'Poses', stopAll: 'Release all',
    online: 'Online', offline: 'Offline', connecting: 'Connecting…',
    offlineNote: '<b>No connection to the arm.</b> Join the Wi-Fi network “Braco” and open 192.168.4.1.',
    speed: 'Speed', slow: 'Slow', normal: 'Normal', fast: 'Fast', instant: 'Jump',
    speedTxt: '{ms} ms per degree', speedJump: 'no smoothing',
    servoN: 'Servo {n}', rename: 'Rename',
    holding: 'Holding', loose: 'Released',
    looseNote: 'Released. The first move jumps straight to the angle you choose.',
    release: 'Release', goHome: 'Home', calibrate: 'More options', moreTg: 'More', moreBack: 'Back',
    allowed: 'Allowed range', minHere: 'Minimum here', maxHere: 'Maximum here',
    reset: 'Delete points and limits', setHome: 'Home here', homeAt: 'Home at {a}°',
    invert: 'Reverse direction', invertHint: 'So “+” always means up or open.',
    flip: 'Swap direction', flipToast: 'Direction swapped. The servo did not move: the angle goes from {from}° to {to}° and “{a}” now goes the other way.',
    limNow: 'Limits {mn}°–{mx}°', limFull: 'No limits (0°–180°)', dirFlipped: 'direction reversed', limResetShort: 'Reset 0–180', limReset: 'Reset limits (0–180)', limResetDone: '{n} limits reset: {mn}°–{mx}°', calResetShort: 'Reset {mn}–{mx}', calReset: 'Reset to the calibration ({mn}–{mx})', calNow: 'calibrated {mn}°–{mx}°', flipHint: 'If “{a}” moves the wrong way, swap the direction.',
    confirm: 'Confirm', cancel: 'Cancel',
    cMin: '{n} minimum becomes {a}°. It will not go below this.',
    cMax: '{n} maximum becomes {a}°. It will not go above this.',
    cReset: 'Delete the points and limits of {n}? It becomes free from 0° to 180°, unprotected.',
    cHome: '{n} home becomes {a}°.',
    errMinMax: 'Minimum must be smaller than maximum.',
    okMin: '{n} minimum: {a}°', okMax: '{n} maximum: {a}°', okReset: '{n} limits reset',
    okHome: '{n} home: {a}°', okInv: '{n}: direction {s}', inverted: 'reversed', normalDir: 'normal',
    released: 'All released', releasedOne: '{n} released',
    savePoseH: 'Save the current position',
    savePoseHint: 'Records where the active servos are. Released ones are left out.',
    save: 'Save', posesH: 'Poses', seqH: 'Sequences',
    posePh: 'Pose name', poseDefault: 'Pose {n}',
    noPoses: 'No poses yet. Put the arm where you want it, name it and press Save.',
    noSeqs: 'No sequences yet. Build one from two or more poses.',
    go: 'Go', del: 'Delete', sure: 'Delete?', play: 'Play', stop: 'Stop', edit: 'Edit',
    newSeq: 'New sequence', editSeq: 'Edit sequence', seqName: 'Sequence name',
    addStep: 'Add step', loop: 'Repeat forever', seqSave: 'Save sequence',
    holdFor: 'wait {s} s', needPoses: 'Save at least one pose first.',
    stepOf: 'step {a} of {b}', running: 'Playing', steps: '{n} steps',
    savedPose: 'Pose “{n}” saved', savedSeq: 'Sequence “{n}” saved',
    poseFull: 'Pose memory is full.', needActive: 'No active servo to save.',
    seqNeed2: 'Add at least one step.',
    names: ['Shoulder', 'Gripper', 'Base', 'Elbow'],
    allowedShort: 'allowed', invTag: 'reversed',
    tabPad: 'Control', padBack: 'Exit', padLoose: 'Servos released',
    padHome: 'Home', gripOpen: 'Open', gripClose: 'Close', gripper: 'Gripper', fullscreen: 'Fullscreen',
    padHint: 'Left: base and shoulder · Right: elbow', fav: 'Shortcut in Control', gamepad: 'Game controller connected',
    cfgTitle: 'Configure robot', cfgRobot: 'Robot', cfgName: 'Robot name', cfgNamePh: 'e.g. Workshop arm',
    cfgActCount: '{n} of {max} actuators', cfgPhoto: 'Photo', cfgPhotoEmpty: 'No photo yet. Upload a photo of your robot and tap it to mark where each actuator is. On the Move screen you tap a point to pick the servo.',
    cfgLoadPhoto: 'Upload photo', cfgChangePhoto: 'Change photo', cfgRemovePhoto: 'Remove photo', cfgClearDot: 'Clear point',
    cfgPlace: 'Tap the photo to mark {n} · {name}', cfgPhotoWork: 'Preparing the photo…', cfgPhotoBig: 'That photo is too big for the ESP32 memory.', cfgPhotoOk: 'Photo saved on the robot', cfgPhotoFail: 'Could not read that photo.',
    cfgActs: 'Actuators', cfgEmptyActs: 'No actuators. Add the first one and pick the pin it is wired to.', cfgAdd: 'Add actuator', cfgRemove: 'Remove', cfgRemoveSure: 'Remove?', cfgRemoved: 'Actuator removed (all servos released)',
    cfgMaxActs: 'Maximum number of actuators reached.', cfgTestHint: 'The − and + buttons test the servo: they engage it and jump to the angle.',
    cfgPickAdd: 'Pick the pin of the new actuator', cfgPickChange: 'Pick the new pin for {name}', cfgPinFree: 'free', cfgPinUsed: 'in use', cfgPinBad: 'not allowed', cfgPinSet: 'Pin {g} connected',
    cfgPinTaken: 'GPIO {g} is already used by {n}.', cfgBadWhy: 'GPIO {g} cannot be used: {why}.',
    why_boot: 'ESP32 boot-strapping pin', why_flash: 'wired to the flash memory', why_input: 'input only', why_uart: 'used by USB/serial',
    cfgProfile: 'Robot profile', cfgProfileHint: 'The profile (actuators, pins, limits, poses, control mapping and photo) is a JSON file you can save, share and import into another ESP32.',
    cfgExport: 'Export profile', cfgImport: 'Import profile', cfgImportAsk: 'Import “{name}” ({n} actuators)? It replaces the current actuators, poses and sequences.',
    cfgImporting: 'Importing…', cfgImportOk: 'Profile imported: {n} actuators', cfgImportBad: 'That file is not a valid profile.', cfgImportPins: 'The profile uses pins this ESP32 does not accept (or duplicates).', cfgImportFail: 'Failed:',
    cfgExportCode: 'Export code', cfgCopy: 'Copy', cfgDownload: 'Download', cfgCopied: 'Copied', cfgCopyManual: 'Select and copy (Ctrl+C)',
    padMap: 'Mapping', mapTitle: 'Control mapping', mapHint: 'Choose which actuator each control moves, how (speed or position) and with what gain. Gain is the top speed: 1× = the robot’s speed, 0.5× = half.', mapNone: '— none —', mapSpeed: 'Speed', mapPos: 'Position', mapDone: 'Done',
    ctl_joyE_x: 'Left stick ↔', ctl_joyE_y: 'Left stick ↕', ctl_joyD_x: 'Right stick ↔', ctl_joyD_y: 'Right stick ↕', ctl_btnMais: 'Button + (hold)', ctl_btnMenos: 'Button − (hold)',
    layerN: 'Layer {n}', ikReach: 'Reach', ikHeight: 'Height', ctrl_toque: 'Touch', ctrl_juntas: 'Joints', ctrl_ik: 'Tip (Cartesian)',
    mapController: 'Controller', mapLayers: 'Layers (one per group of joints)', mapLayerName: 'Layer name', mapRemoveLayer: 'Remove layer',
    mapIkNote: 'The stick moves the tip: left ↕ reach, right ↕ height; ↔ turns the base. Profile segments: {l1} mm and {l2} mm. Tune “calibracao” in the profile (see docs/PROFILE.md).',
    cfgImportPca: 'This firmware has no PCA9685 yet (“pca:…” channels). GPIO pins only.', cfgChannel: 'Channel',
    tiltZero: 'Zero', tiltEnable: 'Enable tilt', tiltCenter: 'Centre',
    tiltInsecure: 'Tilt needs a secure connection (https). The stick and the buttons work.',
    tiltOpenSecure: 'Open the secure version (https)',
    tiltInsecureHint: 'Open the robot over https (README: “Tilt and HTTPS”) or use the stick.',
    tiltPerm: 'Tap “Enable tilt” and allow access to the phone’s motion.',
    tiltInit: 'Reading the sensor…',
    tiltSim: 'No sensor on this device. Drag the bubble to simulate tilt.',
    tiltStale: 'The sensor stopped answering: arm held still.',
    tiltRest: 'Phone lying flat: arm at rest.',
    tiltNeedZero: 'Hold the phone however is comfortable and press Zero.',
    tiltWait: 'Come back to neutral (bubble in the centre) to continue.',
    tiltOffline: 'No link to the arm: stopped. Return to neutral when the link is back.',
    tiltOn: 'Tilt is on. The arm moves while you tilt.',
    tiltDenied: 'Permission to read the tilt was refused. Enable it in Safari settings.',
    tiltNoData: 'The phone has not sent any tilt yet.',
    tiltTooFlat: 'Tilt the phone more (at least {n}° from horizontal) before zeroing.',
    tiltZeroed: 'Neutral position set', tiltLevel: 'Level: phone tilt',
    ctl_tilt_y: 'Tilt forward/back ↕', ctl_tilt_x: 'Tilt sideways ↔', ctrl_inclinacao: 'Tilt',
    tiltSettings: 'Tilt', tilt_zonaMorta: 'Dead zone', tilt_anguloMax: 'Tilt for top speed',
    tiltInvY: 'Reverse forward/back', tiltInvX: 'Reverse sideways',
    tiltZeroHint: 'Zero sets the phone’s neutral position (for example, held at 30°). With the phone lying flat the tilt is at rest and the arm stops.',
    cfgLook: 'Look', themeDark: 'Dark', themeLight: 'Light',
    aboutLine: 'Marioneta, by Atlas Noid. Open-source app and firmware (MIT) to run servo robots from a profile.',
    lblMenos: 'Less', lblMais: 'More', upTo: 'to {a}°', atLimit: 'at the limit',
    coach: 'Drag the ball on the arc or hold the buttons.',
    limits: 'Limits', setLimits: 'Set limits', lockedTitle: 'Limits locked. Tap to unlock the flags.', unlockedTitle: 'Flags unlocked. Tap to lock.',
    unlockedToast: 'Unlocked: drag the flags on the arc', lockedToast: 'Limits locked', flagMin: 'Minimum limit', flagMax: 'Maximum limit',
    nolim: 'This servo has no limits yet.', nolimGo: 'Set them now',
    wizStep: 'Step {n} of 3',
    wiz1T: 'One end', wiz1: 'Take the {name} servo to one end of its travel (as far as is safe). Hold a button to move, tap to step 1°.', wiz1Btn: 'Save point · {a}°',
    wiz2T: 'The other end', wiz2: 'Now take the {name} servo to the other end. The app sorts minimum and maximum for you.', wiz2Btn: 'Save point · {a}°', errLimDiff: 'The two ends must be at least 5° apart.',
    wiz3T: 'Done', wiz3: 'The {name} servo will never leave {mn}° to {mx}°, whether you use the buttons, the arc, the stick or tilt. If you like, save points in between (e.g. “Grab cup”).',
    wizDone: 'Finish', wizMid: 'Point in between', wizCancel: 'Cancel and keep the old ones',
    wizSlow: 'During the wizard the servo can go from {mn}° to {mx}°, slowly. Stop before forcing it.',
    wizSaved: '{n} limits: {mn}°–{mx}°', wizCanceled: 'Previous limits restored',
    ptsH: 'Points', ptsHint: 'tap to go · hold to edit', ptsAdd: 'Save point here', ptsNew: 'New point', ptsEdit: 'Edit point', ptsName: 'Point name', ptsSaveAt: 'Save · {a}°', ptsHere: 'Update to {a}°', ptsDel: 'Delete point', ptsCmd: 'Show in Control', ptsSaved: 'Point “{n}”: {a}°', ptsGone: 'Point deleted', ptsFull: 'At most 4 points per servo.', ptsOut: 'outside the limits', ptsGo: 'Going to “{n}” ({a}°)', ptsSpeed: 'Point speed', ptsSpNormal: 'Normal', ptsSpFast: 'Fast', ptsSpJump: 'Instant', ptsDefault: 'Point {n}', ptsCancel: 'Cancel',
    ptsDup: 'There is already a point there.', ptsMin2: 'Each servo needs at least 2 points (they are the limits).', ptsLoose: 'The servo is released: move it first.', ptsIsLimit: 'This point is a limit of the servo: nothing goes past it.', ptsSaveName: 'Save name', ptsMax: 'Most points per servo',
    ptsWiden: 'This widens the limit from {a}° to {b}°.', ptsWidenBoth: 'This widens the minimum limit from {a}° to {b}° and the maximum from {c2}° to {d}°.', ptsWidenOk: 'Widen and save',
    padPts: 'Points', photoTitle: 'Robot photo', photoSub: 'tap a point to pick the servo', limRange: '{mn}° – {mx}°',
    acopLine: 'Limited by the shoulder: {mn}–{mx}°', acopH: 'Elbow by shoulder', acopHint: 'On this arm (MeArm type) how far the elbow can go depends on the shoulder. Calibration degrees; the board interpolates between points.',
    acopShoulder: 'Shoulder', acopElbow: 'Elbow', acopMeasure: 'Measure here', acopSave: 'Save table', acopReset: 'Restore the measured table', acopDel: 'Delete point',
    acopPause: 'Suspend the table while I measure', acopPauseHint: 'Until you switch this off or the board restarts. The calibration stops still apply.',
    acopSaved: 'Table saved on the board', acopMeasured: 'Shoulder {o}°: elbow {mn}–{mx}° ({e} measured)', acopEdgeMin: 'minimum', acopEdgeMax: 'maximum',
    acopFull: 'The table already has 8 points.', acopBad: 'Invalid values: 0–180, minimum ≤ maximum, no repeated shoulder angle.', acopLoose: 'Move the shoulder and the elbow first (they are released).',
    acopOff: 'No table: the elbow does not depend on the shoulder.', acopNow: 'Now: shoulder {o}° → elbow {mn}–{mx}°', acopPaused: 'Table suspended: careful, only the calibration protects the arm.',
    toggleLang: 'EN'
  }
};
let lang = (() => {
  try { const s = localStorage.getItem('braco.lang'); if (s === 'pt' || s === 'en') return s; } catch (e) {}
  return (navigator.language || 'en').toLowerCase().startsWith('pt') ? 'pt' : 'en';
})();
const T = (k, v) => {
  let s = (I18N[lang][k] !== undefined ? I18N[lang][k] : I18N.en[k]);
  if (typeof s !== 'string') return s;
  if (v) for (const x in v) s = s.split('{' + x + '}').join(v[x]);
  return s;
};

/* ---------------- state ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let ST = null;            // last state from the arm
let online = null;        // null = unknown, true/false
let view = 'move';
let active = 0;           // servo shown on phones
const drag = {};
const pending = {};   // calibration confirmation per actuator
let INFO = null;      // /info (capabilities, safe pins)
let UIX = {};         // robot profile extras saved on the ESP32 (/ui): nome, placa, posFoto, comando
let PHOTO = '';       // robot photo (data URL, /foto)
const N = () => (ST ? ST.s.length : 0);
const SPEEDS = [['slow', 40], ['normal', 15], ['fast', 6], ['instant', 0]];
let builder = { id: 0, name: '', loop: false, steps: [] };

const nameOf = i => (ST && ST.s[i] && ST.s[i].n) ? ST.s[i].n : T('servoN', { n: i + 1 });
const favs = () => { try { return JSON.parse(localStorage.getItem('braco.fav') || '[]'); } catch (e) { return []; } };
const setFavs = a => { try { localStorage.setItem('braco.fav', JSON.stringify(a)); } catch (e) {} };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/*BLE*/

/* ---------------- network ---------------- */
const queue = []; let busy = false;
function send(cmd, key) {
  if (key) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].key === key) queue.splice(i, 1);
  return new Promise(res => { queue.push({ cmd, key, res }); pump(); });
}
/* On https (the page is only opened that way for the tilt controller) every request would cost a TLS handshake (~1.4 s on the ESP32),
   so the page keeps ONE WebSocket (wss://…/ws) and sends "<id>|<command>" frames; plain http keeps using fetch. Falls back to fetch if the socket cannot open. */
const WS = { sock: null, p: null, id: 0, pend: new Map(), fail: 0, sent: 0 };
window.__ws = WS;                                   // read-only peek for tests/tilt_test.py
const useWs = () => location.protocol === 'https:' && typeof WebSocket !== 'undefined' && WS.fail < 3;
function wsConn() {
  if (WS.sock && WS.sock.readyState === 1) return Promise.resolve(WS.sock);
  if (WS.p) return WS.p;
  return WS.p = new Promise((res, rej) => {
    let s, opened = false; try { s = new WebSocket('wss://' + location.host + '/ws'); } catch (e) { WS.p = null; WS.fail++; return rej(e); }
    const tmo = setTimeout(() => { if (!opened) try { s.close(); } catch (_) {} }, 6000);
    s.onopen = () => { opened = true; clearTimeout(tmo); WS.sock = s; WS.fail = 0; res(s); };
    s.onmessage = ev => { const m = String(ev.data), k = m.indexOf('|'), cb = WS.pend.get(m.slice(0, k)); if (cb) { WS.pend.delete(m.slice(0, k)); cb.res(m.slice(k + 1)); } };
    const dead = () => {
      clearTimeout(tmo); if (WS.sock === s) WS.sock = null; WS.p = null; if (!opened) { WS.fail++; rej(new Error('ws')); }
      WS.pend.forEach(cb => cb.rej(new Error('ws closed'))); WS.pend.clear();
    };
    s.onclose = dead; s.onerror = () => { try { s.close(); } catch (_) {} };
  });
}
async function wsCall(msg) {
  const s = await wsConn();
  return new Promise((res, rej) => {
    const id = String(++WS.id), t = setTimeout(() => { WS.pend.delete(id); rej(new Error('ws timeout')); }, 5000);
    WS.pend.set(id, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
    try { s.send(id + '|' + msg); WS.sent++; } catch (e) { WS.pend.delete(id); clearTimeout(t); rej(e); }
  });
}
async function apiText(path, cmd) {
  if (via === 'ble') return path === '/c' ? btCall(cmd) : btState();
  if (useWs()) { try { return await wsCall(path === '/c' ? cmd : '@state'); } catch (e) { /* fall through to fetch */ } }
  const r = await fetch(path === '/c' ? '/c?q=' + encodeURIComponent(cmd) : '/api/state', { cache: 'no-store' });
  return r.text();
}
async function pump() {
  if (busy) return; busy = true;
  while (queue.length) {
    const it = queue.shift();
    try { const txt = await apiText('/c', it.cmd); setOnline(true); it.res(txt); }
    catch (e) { setOnline(false); it.res(''); }
  }
  busy = false; if (!holds.size) poll(true);       // while a button is held the regular (slower) poll is enough: no state read per command
}
let pollTimer = 0, polling = false;
async function poll(now) {
  clearTimeout(pollTimer);
  if (polling) return; 
  if (!now) { pollTimer = setTimeout(() => poll(true), online === false ? 1500 : (document.hidden ? 3000 : (view === 'pad' ? 250 : holds.size ? 600 : 500))); return; }
  polling = true;
  try {
    const d = JSON.parse(await apiText('/api/state')); setOnline(true); ingest(d);
  } catch (e) { setOnline(false); }
  polling = false; poll(false);
}
function setOnline(v) {
  if (online === v) return; online = v;
  const c = $('#conn'); c.className = 'conn ' + (v ? 'on' : 'off');
  $('#connTxt').textContent = v ? onTxt() : T('offline');
  $('#padConn').className = 'conn ' + (v ? 'on' : 'off'); $('#padConn span').textContent = v ? onTxt() : T('offline');
  document.body.classList.toggle('off', !v);
  const n = $('#offNote'); n.hidden = v; n.innerHTML = offText();
}

/* ---------------- dial geometry ---------------- */
const CX = 160, CY = 170, R = 124;
const pt = (deg, r = R) => { const a = deg * Math.PI / 180; return [CX - r * Math.cos(a), CY - r * Math.sin(a)]; };
const arc = (a, b, r = R) => { const p = pt(a, r), q = pt(b, r); return `M${p[0].toFixed(1)} ${p[1].toFixed(1)}A${r} ${r} 0 0 1 ${q[0].toFixed(1)} ${q[1].toFixed(1)}`; };

function dialSVG(i) {
  const ticks = [0, 30, 60, 90, 120, 150, 180].map(d => { const p = pt(d, R + 22), q = pt(d, R + (d % 90 ? 28 : 30)); return `<line class="tick" x1="${p[0].toFixed(1)}" y1="${p[1].toFixed(1)}" x2="${q[0].toFixed(1)}" y2="${q[1].toFixed(1)}"/>`; }).join('');
  const flag = k => `<g class="flag f${k}" data-f="${k}"><line class="fline" x1="0" y1="0" x2="0" y2="0"/><g class="fh"><circle class="hit" r="24"/><circle class="fc" r="14"/><g class="lk"><rect x="-5" y="-.5" width="10" height="7.6" rx="1.6"/><path class="shk s-on" d="M-3 -.5V-3.4a3 3 0 0 1 6 0V-.5"/><path class="shk s-off" d="M-3 -.5V-3.4a3 3 0 0 1 5.6-1.5"/></g></g><text class="fv" text-anchor="middle"></text></g>`;
  return `<svg class="dial" viewBox="-16 0 352 184" role="slider" aria-valuemin="0" aria-valuemax="180" tabindex="0" data-i="${i}">
    <defs><pattern id="hatch${i}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="none"/><line x1="0" y1="0" x2="0" y2="8" stroke="var(--ink-3)" stroke-width="2.2" opacity=".55"/></pattern></defs>
    <path class="track" d="${arc(0, 180)}"/>
    <path class="forbid fl" stroke="url(#hatch${i})" d=""/><path class="forbid fr" stroke="url(#hatch${i})" d=""/>
    <path class="cpl" stroke="url(#hatch${i})" d=""/>
    <path class="band" d="${arc(0, 180)}"/>
    <path class="preview" d=""/>
    ${ticks}
    <text class="tl" x="160" y="11">90</text>
    <g class="pms"></g>
    ${flag('a')}${flag('b')}
    <text class="cpl-t" x="160" y="179"></text>
    <text class="num" x="160" y="152"><tspan class="nv">90</tspan><tspan dx="2">°</tspan></text>
    <g class="knob-g"><circle class="real" r="7" cx="0" cy="0" style="display:none"/><circle class="knob" r="17" cx="0" cy="0"/></g>
  </svg>`;
}

/* ---------------- build skeleton ---------------- */
const marc = (a, b) => { const f = d => [30 - 24 * Math.cos(d * Math.PI / 180), 30 - 24 * Math.sin(d * Math.PI / 180)]; const p = f(a), q = f(b); return `M${p[0].toFixed(1)} ${p[1].toFixed(1)}A24 24 0 0 1 ${q[0].toFixed(1)} ${q[1].toFixed(1)}`; };
let builtN = -1;
function build() {
  const sv = $('#servos'), pk = $('#picker'); builtN = N();
  sv.innerHTML = ''; pk.innerHTML = '';
  document.documentElement.style.setProperty('--cols', Math.min(Math.max(builtN, 1), 4));
  pk.style.setProperty('--n', builtN); pk.classList.toggle('scroll', builtN > 4);
  for (let i = 0; i < builtN; i++) {
    pk.insertAdjacentHTML('beforeend', `<button role="tab" data-p="${i}"><span class="pn"></span><svg class="mini" viewBox="0 0 60 34" aria-hidden="true"><path class="t" d="${marc(0, 180)}"/><path class="b" d=""/><circle class="k" r="4.2"/></svg><span class="pa">–</span></button>`);
    sv.insertAdjacentHTML('beforeend', `
    <article class="servo" data-s="${i}">
      <div class="s-head"><span class="s-num">${i + 1}</span>
        <input class="s-name" type="text" maxlength="14" aria-label="${esc(T('rename'))}" autocomplete="off" enterkeyhint="done">
        <span class="s-state"></span><button type="button" class="moretg" aria-expanded="false"><span class="mt"></span><i aria-hidden="true"></i></button></div>
      <div class="nolim" hidden><span></span><button class="btn sec" type="button" data-a="wiz"></button></div>
      <div class="stage">${dialSVG(i)}</div>
      <p class="coach" hidden></p>
      <p class="loose-note" hidden></p>
      <div class="holds">
        <button type="button" class="hold" data-h="-1"><span class="gl"></span><b></b><small></small></button>
        <button type="button" class="hold" data-h="1"><span class="gl"></span><b></b><small></small></button>
      </div>
      <div class="pts"><div class="limline"><span class="lt"></span><button type="button" class="limfix" data-a="limreset"></button></div><div class="pts-h"><span class="lab"></span><span class="ph2"></span></div><div class="pts-row"></div></div>
      <div class="ped" hidden></div>
      <div class="sec-a">
      <div class="steps sec">
        <button class="key" type="button" data-d="-10">−10°</button><button class="key" type="button" data-d="10">+10°</button>
        <button class="key" type="button" data-a="home"></button><button class="key" type="button" data-a="release"></button>
      </div>
      <button type="button" class="flip flipbtn" data-a="flip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 20V5M8 5 4.5 8.5M8 5l3.5 3.5M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5"/></svg><span></span></button>
      <div class="limrow">
        <button type="button" class="lockbtn" data-a="lock" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path class="s-on" d="M8 11V8a4 4 0 0 1 8 0v3"/><path class="s-off" d="M8 11V8a4 4 0 0 1 7.6-1.7"/></svg><span class="lr"></span></button>
        <button class="btn primary" type="button" data-a="wiz"></button>
        <button class="btn limreset" type="button" data-a="limreset"></button>
      </div>
      </div>
      <div class="wiz" hidden></div>
      <div class="cal sec-b">
        <button type="button" class="caltg" aria-expanded="false"><span class="lbl"></span><span class="chips"></span></button>
        <div class="cal-body">
          <label class="switch"><input type="checkbox" data-a="inv"><span class="sw"></span><span class="t"></span></label>
          <div class="ptsp"><span class="ed-label"></span><div class="seg2"><button type="button" data-psp="-1"></button><button type="button" data-psp="5"></button><button type="button" data-psp="0"></button></div></div>
          <div class="confirm" hidden></div>
          <div class="two"><button class="btn" data-a="sethome"></button><button class="btn" data-a="reset"></button></div>
          <div class="acoped" hidden></div>
        </div>
      </div>
    </article>`);
  }
  if (active >= builtN) active = 0;
  sv.querySelectorAll('.servo').forEach(el => wireServo(el, +el.dataset.s));
  paintActive();
}
function paintActive() {
  document.querySelectorAll('.servo').forEach((el, i) => el.classList.toggle('active', i === active));
  document.querySelectorAll('#picker button').forEach((b, i) => b.setAttribute('aria-selected', i === active));
  if (typeof paintPhoto === 'function') paintPhoto();
}

pickerWire();
function pickerWire() { $('#picker').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { active = +b.dataset.p; paintActive(); paintPhoto(); } }); }

/* ---------------- servo interactions ---------------- */
function curT(i) { return ST ? ST.s[i].t : 90; }
function move(i, a) {
  if (!ST) return;
  const s = ST.s[i], [lo, hi] = rangeOf(i); a = clamp(Math.round(a), lo, hi); dismissCoach();
  s.t = a; if (!s.on) { s.on = true; s.a = a; }
  paintServo(i); send(`${i + 1} ${a}`, 'm' + i);
}
function wireServo(el, i) {
  $('.moretg', el).addEventListener('click', () => setMore(!document.body.classList.contains('more')));
  $('.caltg', el).addEventListener('click', e => { const c = e.currentTarget.closest('.cal'); c.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(c.classList.contains('open'))); });
  el.querySelectorAll('.steps .key[data-d]').forEach(b => {
    b.addEventListener('click', () => { dismissCoach(); move(i, curT(i) + (+b.dataset.d)); });
    let t1 = 0, t2 = 0;      // hold to repeat
    const stop = () => { clearTimeout(t1); clearInterval(t2); };
    b.addEventListener('pointerdown', () => { stop(); t1 = setTimeout(() => { t2 = setInterval(() => move(i, curT(i) + (+b.dataset.d)), 140); }, 450); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
  });
  el.querySelectorAll('.hold').forEach(b => holdWire(b, i, +b.dataset.h));

  const svg = $('.dial', el);
  const angleAt = e => {
    const r = svg.getBoundingClientRect(), k = r.width / 352;
    const x = (e.clientX - r.left) / k - 16, y = (e.clientY - r.top) / k;
    let a = Math.atan2(CY - y, CX - x) * 180 / Math.PI;
    if (a < 0) a = x < CX ? 0 : 180;
    return a;
  };
  let lastSend = 0, fdrag = null;
  svg.addEventListener('pointerdown', e => {
    const f = e.target.closest('.flag');
    if (f) {                                        // a limit flag: locked = tap to unlock, unlocked = drag it
      e.preventDefault(); if (wiz[i]) return;
      if (!unlocked[i]) { setUnlocked(i, true); toast(T('unlockedToast')); return; }
      const pl = pointsOf(i); if (pl.length < 2) return;
      fdrag = f.dataset.f === 'a' ? 'lo' : 'hi'; svg.setPointerCapture(e.pointerId); svg.classList.add('fdrag'); setUnlocked(i, true);
      fprev[i] = { lo: pl[0].a, hi: pl[pl.length - 1].a }; return;
    }
    const m = e.target.closest('.pm');
    if (m) { e.preventDefault(); dismissCoach(); goPoint(i, +m.dataset.k); return; }
    svg.setPointerCapture(e.pointerId); drag[i] = true; svg.classList.add('drag'); dismissCoach(); move(i, angleAt(e)); lastSend = performance.now();
  });
  svg.addEventListener('pointermove', e => {
    if (fdrag) {
      const pl = pointsOf(i), a = Math.round(angleAt(e));
      if (fdrag === 'lo') fprev[i].lo = clamp(a, 0, (pl.length > 2 ? pl[1].a : fprev[i].hi) - (pl.length > 2 ? 1 : 5));
      else fprev[i].hi = clamp(a, (pl.length > 2 ? pl[pl.length - 2].a : fprev[i].lo) + (pl.length > 2 ? 1 : 5), 180);
      paintServo(i); return;
    }
    if (!drag[i]) return; const a = angleAt(e);
    if (performance.now() - lastSend > 70) { move(i, a); lastSend = performance.now(); } else { const s = ST.s[i], r = rangeOf(i); s.t = clamp(Math.round(a), r[0], r[1]); paintServo(i); }
  });
  const end = e => {
    if (fdrag) {
      const k = fdrag, fp = fprev[i], pl = pointsOf(i); fdrag = null; svg.classList.remove('fdrag'); fprev[i] = null;
      if (fp) { const a = k === 'lo' ? fp.lo : fp.hi, idx = k === 'lo' ? 0 : pl.length - 1; if (pl[idx] && pl[idx].a !== a) { pl[idx] = { ...pl[idx], a }; commitPoints(i, pl); } }
      paintServo(i); return;
    }
    if (!drag[i]) return; move(i, ST.s[i].t); drag[i] = false; svg.classList.remove('drag');
  };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  svg.addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (d) { e.preventDefault(); dismissCoach(); move(i, curT(i) + d); }
  });

  const nm = $('.s-name', el);
  nm.addEventListener('change', () => { const v = nm.value.trim().slice(0, 14); send(`nome ${i + 1} ${v}`).then(() => poll(true)); nm.blur(); });
  nm.addEventListener('keydown', e => { if (e.key === 'Enter') nm.blur(); });

  // preset points: tap = go there (fast, stops exactly), press and hold = edit
  const pr = $('.pts-row', el); let lpT = 0, lpFired = false;
  pr.addEventListener('pointerdown', e => { const b = e.target.closest('.pt[data-k]'); if (!b) return; lpFired = false; clearTimeout(lpT); lpT = setTimeout(() => { lpFired = true; openPtEditor(i, +b.dataset.k); }, 550); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => pr.addEventListener(ev, () => clearTimeout(lpT)));
  pr.addEventListener('click', e => { const b = e.target.closest('.pt[data-k]'); if (!b) return; if (lpFired) { lpFired = false; return; } dismissCoach(); goPoint(i, +b.dataset.k); });
  pr.addEventListener('contextmenu', e => e.preventDefault());

  el.addEventListener('input', e => { if (e.target.classList.contains('ped-name') && ptsEd[i]) ptsEd[i].name = e.target.value; });
  el.addEventListener('change', e => { if (e.target.dataset.pc !== undefined && ptsEd[i]) ptsEd[i].c = e.target.checked; });
  el.addEventListener('click', e => {
    const sp = e.target.closest('[data-psp]'); if (sp) { UIX.pontosVel = +sp.dataset.psp; saveUIX(); for (let k = 0; k < N(); k++) paintServo(k); return; }
    const pm = e.target.closest('[data-pmax]'); if (pm) { UIX.pontosMax = clamp(MAXPTS() + (+pm.dataset.pmax), 2, 6); saveUIX(); for (let k = 0; k < N(); k++) paintServo(k); return; }
    const sg = e.target.closest('[data-sug]'); if (sg && ptsEd[i]) { ptsEd[i].name = sg.dataset.sug; const inp = $('.ped-name', el); if (inp) inp.value = sg.dataset.sug; return; }
    const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'INPUT') return;
    const a = b.dataset.a, s = ST.s[i];
    if (a === 'release') { send(`solta ${i + 1}`).then(() => { toast(T('releasedOne', { n: nameOf(i) })); poll(true); }); }
    else if (a === 'home') { send(`casa ${i + 1}`).then(() => poll(true)); }
    else if (a === 'reset') { pending[i] = { k: 'reset' }; paintServo(i); }
    else if (a === 'sethome') { pending[i] = { k: 'home', v: s.t }; paintServo(i); }
    else if (a === 'cancel') { pending[i] = null; paintServo(i); }
    else if (a === 'ok') { applyPending(i); }
    else if (a === 'lock') { if (pointsOf(i).length < 2) return; const on = !unlocked[i]; setUnlocked(i, on); toast(T(on ? 'unlockedToast' : 'lockedToast')); }
    else if (a === 'wiz') { wizStart(i); }
    else if (a === 'wizmark') { wizMark(i); }
    else if (a === 'wizmid') { const w = wiz[i]; delete wiz[i]; syncWiz(); paintServo(i); if (w) openPtEditor(i, -1); }
    else if (a === 'wizdone') { delete wiz[i]; syncWiz(); paintServo(i); }
    else if (a === 'wizcancel') { wizCancel(i); }
    else if (a === 'flip') { flipDir(i); }
    else if (a === 'limreset') { resetLimits(i); }
    else if (a === 'ptadd') { openPtEditor(i, -1); }
    else if (a === 'ptcancel') { ptsEd[i] = null; paintServo(i); }
    else if (a === 'ptsave') { ptSave(i); }
    else if (a === 'ptupd') { ptSave(i, true); }
    else if (a === 'ptdel') { ptDelete(i); }
    else if (a === 'pconfok') { const c = pconf[i]; pconf[i] = null; if (c) { commitPoints(i, c.list, { confirmed: true }); } paintServo(i); }
    else if (a === 'pconfno') { pconf[i] = null; paintServo(i); }
    else if (a === 'acmeasure') { acopMeasure(i); }
    else if (a === 'acsave') { acopSave(); }
    else if (a === 'acreset') { acopEd = null; send('acop padrao').then(r => { toast(T('acopSaved')); poll(true); }); }
    else if (a === 'acdel') { const d = acopDraft(); if (d.length > 1) { d.splice(+b.dataset.r, 1); acopEd = d; acopPaintAll(); } }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.acp !== undefined) { send('acop pausa ' + (t.checked ? 1 : 0)).then(() => poll(true)); if (t.checked) toast(T('acopPaused')); return; }
    if (t.dataset.ac === undefined) return;
    const [r, c] = t.dataset.ac.split(',').map(Number), d = acopDraft(); if (!d[r]) return;
    d[r][c] = clamp(Math.round(+t.value || 0), 0, 180); acopEd = d; acopPaintAll(true);
  });
  $('input[data-a=inv]', el).addEventListener('change', () => flipDir(i));
}
// Swap one servo's direction (Move button, "Set limits" wizard and the checkbox in More options all land here: one state, one firmware command).
// The firmware keeps the physical range: logical limits/home/poses become 180 - x. The points, the wizard marks and the dial follow at once.
const flipping = {};
function flipDir(i) {
  if (!ST || flipping[i]) return; const s = ST.s[i], on = !s.inv, m = a => 180 - a;
  const pl = pointsOf(i); if (pl.length) setPoints(i, pl.map(p => ({ ...p, a: m(p.a) })));
  const w = wiz[i]; if (w) { w.old = [m(w.old[1]), m(w.old[0])]; if (w.l1 !== null && w.l1 !== undefined) w.l1 = m(w.l1); }
  pending[i] = null; pconf[i] = null; ptsEd[i] = null; fprev[i] = null;
  [s.mn, s.mx] = [m(s.mx), m(s.mn)]; s.t = m(s.t); s.a = m(s.a); s.h = m(s.h); s.inv = on;
  flipping[i] = true; paintServo(i);
  toast(T('flipToast', { a: holdLabels(i).plus, from: m(s.t), to: s.t }));
  send(`inv ${i + 1} ${on ? 1 : 0}`).then(() => { flipping[i] = false; poll(true); }, () => { flipping[i] = false; });
}
const calOf = s => [isFinite(s.cmn) ? s.cmn : 0, isFinite(s.cmx) ? s.cmx : 180];   // the calibration page's stops (logical frame); 0–180 = none
/* v2.5 coupled limits (firmware: src/acop.h). ST.acop = { o, c (1-based shoulder/elbow), on, t: [[shoulder, min, max]…] physical, lo, hi (elbow now, logical) } */
const acopOf = () => (ST && ST.acop && ST.s[ST.acop.o - 1] && ST.s[ST.acop.c - 1]) ? ST.acop : null;
const acopOn = () => { const A = acopOf(); return A && A.on ? A : null; };
function rangeOf(i) {                     // where servo i may go RIGHT NOW: its limits, and for the elbow also the range the shoulder allows
  const s = ST.s[i], A = acopOn(); if (!A || A.c - 1 !== i) return [s.mn, s.mx];
  const sh = ST.s[A.o - 1]; return ACOP.cotRange(A.t, sh, s, sh.a);
}
const fis = (s, a) => (s.inv ? 180 - a : a);
function resetLimits(i) {               // the way out when a servo is stuck at a limit: 0°–180° again (names and in-between points stay)
  if (!ST || wiz[i]) return; const s = ST.s[i], pl = pointsOf(i);
  ptsEd[i] = null; pconf[i] = null; pending[i] = null; fprev[i] = null; setUnlocked(i, false);
  let done = false;
  const [lo, hi] = calOf(s);
  if (pl.length >= 2) { const inner = pl.slice(1, -1).filter(p => p.a > lo && p.a < hi); done = commitPoints(i, [{ ...pl[0], a: lo }, ...inner, { ...pl[pl.length - 1], a: hi }], { confirmed: true }); }
  if (!done) { setPoints(i, []); s.mn = lo; s.mx = hi; send(`lim ${i + 1} ${lo} ${hi}`).then(() => poll(true)); }
  toast(T('limResetDone', { n: nameOf(i), mn: lo, mx: hi })); paintServo(i);
}
function applyPending(i) {
  const p = pending[i], s = ST.s[i]; pending[i] = null; let cmd = '', msg = '';
  if (p.k === 'reset') { const [lo, hi] = calOf(s); cmd = `lim ${i + 1} ${lo} ${hi}`; msg = T('okReset', { n: nameOf(i) }); setPoints(i, []); s.mn = lo; s.mx = hi; }
  if (p.k === 'home') { cmd = `defcasa ${i + 1} ${p.v}`; msg = T('okHome', { n: nameOf(i), a: p.v }); }
  paintServo(i);
  send(cmd).then(() => { toast(msg); poll(true); });
}

/* ---------------- spring buttons: hold = moves continuously, release = stops exactly there, short tap = 1° ---------------- */
const holds = new Set();
// «hold» is an intention (speed fraction), the firmware ramps and stops by itself after JOY_TIMEOUT_MS (500) of silence: one repeat per 250 ms is enough (was 110 ms).
const HOLD_KEEPALIVE_MS = 250;
function stopHolds() { holds.forEach(h => h.cancel()); }
function holdWire(btn, i, dir) {
  let down = false, long = false, tmr = 0, iv = 0, t0 = 0;
  const frac = () => (wiz[i] ? 0.3 : (performance.now() - t0 > 1500 ? 1 : 0.55));      // gentle, then faster; slow while setting limits
  const tick = () => send(`joy ${i + 1}:${(dir * frac()).toFixed(2)}`, 'hold');
  const begin = () => {
    long = true; dismissCoach(); btn.classList.add('down');
    const s = ST.s[i]; if (!s.on) move(i, s.t);                                           // engages a released servo where the dial shows it
    t0 = performance.now(); tick(); iv = setInterval(tick, HOLD_KEEPALIVE_MS);
  };
  const finish = step => {
    if (!down) return; down = false; clearTimeout(tmr); clearInterval(iv); btn.classList.remove('down'); holds.delete(ctl);
    if (long) { long = false; send('joy', 'hold').then(() => poll(true)); }
    else if (step) { dismissCoach(); move(i, curT(i) + dir); }
  };
  const ctl = { cancel: () => finish(false) };
  btn.addEventListener('pointerdown', e => { if (down || e.button > 0) return; down = true; holds.add(ctl); try { btn.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); tmr = setTimeout(begin, 220); });
  btn.addEventListener('pointerup', () => finish(true));
  ['pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, () => finish(false)));
  btn.addEventListener('contextmenu', e => e.preventDefault());
  btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); move(i, curT(i) + dir); } });
}
window.addEventListener('blur', () => stopHolds());
document.addEventListener('visibilitychange', () => { if (document.hidden) stopHolds(); });

/* ---------------- meaning labels for the two buttons ("Baixar / Subir" instead of "− / +") ---------------- */
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const KINDS = [['ud', /ombro|shoulder/], ['ef', /cotovelo|elbow/], ['oc', /garra|pinca|gripper|claw|grip|hand|mao/], ['ud', /punho|pulso|wrist/], ['lr', /base|rotacao|rotation|swivel|cintura|waist|torre|yaw/]];
const KIND_TXT = { ud: { pt: ['Baixar', 'Subir'], en: ['Lower', 'Raise'] }, lr: { pt: ['Esquerda', 'Direita'], en: ['Left', 'Right'] }, oc: { pt: ['Fechar', 'Abrir'], en: ['Close', 'Open'] }, ef: { pt: ['Recolher', 'Esticar'], en: ['Retract', 'Extend'] } };
const END_NAMES = { oc: { pt: ['Fechada', 'Aberta'], en: ['Closed', 'Open'] }, ud: { pt: ['Em baixo', 'Em cima'], en: ['Down', 'Up'] }, lr: { pt: ['Esquerda', 'Direita'], en: ['Left', 'Right'] }, ef: { pt: ['Recolhido', 'Esticado'], en: ['Retracted', 'Extended'] } };
const MID_NAMES = { oc: { pt: ['Meio', 'Pegar copo'], en: ['Half', 'Grab cup'] }, ud: { pt: ['Pegar', 'Largar'], en: ['Pick', 'Drop'] }, lr: { pt: ['Centro'], en: ['Centre'] }, ef: { pt: ['Meio'], en: ['Half'] } };
const ICONS = {
  ud: ['M12 5v14M6 13l6 6 6-6', 'M12 19V5M6 11l6-6 6 6'], lr: ['M19 12H5M11 6l-6 6 6 6', 'M5 12h14M13 6l6 6-6 6'],
  oc: ['M4 12h6M20 12h-6M7 8l3 4-3 4M17 8l-3 4 3 4', 'M10 12H4M14 12h6M7 8l-3 4 3 4M17 8l3 4-3 4'],
  ef: ['M17 7L7 17M7 9v8h8', 'M7 17L17 7M9 7h8v8'], pm: ['M5 12h14', 'M12 5v14M5 12h14']
};
function servoKind(i) { const n = norm(nameOf(i)); for (const [k, re] of KINDS) if (re.test(n)) return k; return ''; }
function holdLabels(i) {
  const k = servoKind(i), o = (UIX && UIX.rotulos && UIX.rotulos[i + 1]) || {};
  const pick = (v, d) => v ? (typeof v === 'string' ? v : (v[lang] || v.pt || v.en || d)) : d;
  const d = k ? KIND_TXT[k][lang] : [T('lblMenos'), T('lblMais')];
  return { kind: k || 'pm', minus: pick(o.menos, d[0]), plus: pick(o.mais, d[1]) };
}
const endName = (i, hi) => { const k = servoKind(i); return (k ? END_NAMES[k][lang] : (lang === 'pt' ? ['Mínimo', 'Máximo'] : ['Minimum', 'Maximum']))[hi ? 1 : 0]; };

/* ---------------- first-use coach ---------------- */
const coachOn = () => { try { return !localStorage.getItem('marioneta.dica'); } catch (e) { return false; } };
function dismissCoach() {
  if (!coachOn()) return;
  try { localStorage.setItem('marioneta.dica', '1'); } catch (e) {}
  document.querySelectorAll('.coach').forEach(c => { c.hidden = true; }); document.querySelectorAll('.dial.hinting').forEach(d => d.classList.remove('hinting'));
}

/* ---------------- preset points. A servo's list of points (min 2, max 4 by default) includes its limits:
   the two outermost are the hard limits (the firmware enforces them), the others are stops in between. ---------------- */
const unlocked = {}, unlockT = {}, fprev = {}, wiz = {}, ptsEd = {}, pconf = {};
const MAXPTS = () => clamp(+(UIX && UIX.pontosMax) || 4, 2, 6);
const ptsRaw = i => ((UIX && UIX.pontos && UIX.pontos[i + 1]) || []).filter(p => p && isFinite(p.a));
const pointsOf = i => ptsRaw(i).slice().sort((x, y) => x.a - y.a);
const ptSpeed = () => (UIX && UIX.pontosVel !== undefined ? +UIX.pontosVel : 5);          // ms per degree; -1 = the general speed
function setPoints(i, list) {
  UIX.pontos = UIX.pontos || {};
  if (list.length) UIX.pontos[i + 1] = list.map(p => ({ n: String(p.n).slice(0, 14), a: Math.round(p.a), ...(p.c !== undefined ? { c: p.c ? 1 : 0 } : {}) })); else delete UIX.pontos[i + 1];
  saveUIX();
}
function setUnlocked(i, on) {
  unlocked[i] = on; clearTimeout(unlockT[i]);
  if (on) unlockT[i] = setTimeout(() => { unlocked[i] = false; paintServo(i); }, 12000);
  paintServo(i);
}
function goPoint(i, k) {
  const p = pointsOf(i)[k]; if (!p || !ST) return;
  const s = ST.s[i], a = clamp(p.a, s.mn, s.mx), ms = ptSpeed();
  s.t = a; if (!s.on) { s.on = true; s.a = a; }
  paintServo(i);
  send(ms >= 0 && s.on ? `ir ${i + 1} ${a} ${ms}` : `${i + 1} ${a}`, 'm' + i).then(() => poll(true));
}
let ptsReady = { ui: false }; const fwLim = [];
// v2.4: THE BOARD IS THE SOURCE OF TRUTH. The limits and the direction come from /api/state and are never sent back on their own:
// only a tap (swap direction, a point, the wizard, «Reset») sends `lim`/`inv`. When the board's limits are not the ends of the
// saved points (another app, the calibration page, an older profile), the points follow the board, in memory only (nothing is
// written; the next explicit edit saves them). Runs on load and whenever the board reports different limits.
function normalizePoints() {
  if (!ST || !ptsReady.ui) return;
  ST.s.forEach((s, i) => {
    const key = s.mn + '-' + s.mx + '-' + (s.inv ? 1 : 0);
    if (fwLim[i] === key || flipping[i] || wiz[i]) { fwLim[i] = fwLim[i] || key; return; }
    fwLim[i] = key;
    const pl = pointsOf(i), full = s.mn <= 0 && s.mx >= 180;
    if (pl.length >= 2 && pl[0].a === s.mn && pl[pl.length - 1].a === s.mx) return;
    let nl;
    if (pl.length >= 2) {
      const inner = pl.slice(1, -1).filter(p => p.a > s.mn && p.a < s.mx);
      nl = [{ ...pl[0], a: s.mn }, ...inner, { ...pl[pl.length - 1], a: s.mx }];
    } else if (!full) {
      nl = pl.filter(p => p.a > s.mn && p.a < s.mx).concat([{ n: endName(i, 0), a: s.mn }, { n: endName(i, 1), a: s.mx }]).sort((x, y) => x.a - y.a);
    } else return;
    UIX.pontos = UIX.pontos || {};
    UIX.pontos[i + 1] = nl.map(p => ({ n: String(p.n).slice(0, 14), a: Math.round(p.a), ...(p.c !== undefined ? { c: p.c ? 1 : 0 } : {}) }));   // memory only: no saveUIX, no `lim`
  });
}
function commitPoints(i, list, o = {}) {
  const s = ST.s[i]; list = list.slice().sort((a, b) => a.a - b.a);
  for (let k = 1; k < list.length; k++) if (list[k].a - list[k - 1].a < 1) { toast(T('ptsDup')); return false; }
  let lo = s.mn, hi = s.mx;
  if (list.length >= 2) { lo = list[0].a; hi = list[list.length - 1].a; if (hi - lo < 5) { toast(T('errLimDiff')); return false; } }
  if (list.length >= 2 && (lo < s.mn || hi > s.mx) && !o.confirmed) { pconf[i] = { list, lo, hi, from: [s.mn, s.mx] }; ptsEd[i] = null; paintServo(i); return false; }
  setPoints(i, list); ptsEd[i] = null; pconf[i] = null;
  if (list.length >= 2 && (lo !== s.mn || hi !== s.mx)) { s.mn = lo; s.mx = hi; s.t = clamp(s.t, lo, hi); send(`lim ${i + 1} ${lo} ${hi}`).then(() => poll(true)); }
  paintServo(i); return true;
}
function widenText(c) {
  const dn = c.lo < c.from[0], up = c.hi > c.from[1];
  if (dn && up) return T('ptsWidenBoth', { a: c.from[0], b: c.lo, c2: c.from[1], d: c.hi });
  return T('ptsWiden', { a: dn ? c.from[0] : c.from[1], b: dn ? c.lo : c.hi });
}
function openPtEditor(i, k) {
  if (!ST || wiz[i]) return; const s = ST.s[i], pl = pointsOf(i); pending[i] = null; pconf[i] = null;
  if (k < 0) {
    if (pl.length >= MAXPTS()) return toast(T('ptsFull'));
    if (!s.on) return toast(T('ptsLoose'));
    const used = pl.map(p => p.n), sug = ((MID_NAMES[servoKind(i)] || {})[lang] || []).filter(n => !used.includes(n));
    ptsEd[i] = { mode: 'new', k: -1, name: sug[0] || T('ptsDefault', { n: pl.length + 1 }), sug, c: undefined };
  } else {
    const p = pl[k]; if (!p) return; const used = pl.filter((_, j) => j !== k).map(x => x.n), sug = ((MID_NAMES[servoKind(i)] || {})[lang] || []).filter(n => !used.includes(n));
    ptsEd[i] = { mode: 'edit', k, name: p.n, sug, c: p.c };
  }
  paintServo(i);
  // the editor opens below the points: bring it fully above the bottom bar
  requestAnimationFrame(() => {
    const e = $('.servo.active .ped'), d = $('.dock'); if (!e || !d) return;
    const over = e.getBoundingClientRect().bottom - d.getBoundingClientRect().top + 12;
    if (over > 0) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
}
function ptSave(i, updateAngle) {
  const ed = ptsEd[i], s = ST.s[i]; if (!ed) return;
  const name = (ed.name || '').replace(/["\\|]/g, '').trim().slice(0, 14) || T('ptsDefault', { n: pointsOf(i).length + 1 });
  const pl = pointsOf(i), cval = ed.c === undefined ? undefined : !!ed.c;
  if (ed.mode === 'new') { if (!s.on) return toast(T('ptsLoose')); pl.push({ n: name, a: s.t, ...(cval !== undefined ? { c: cval } : {}) }); }
  else { const old = pl[ed.k]; if (!old) return; pl[ed.k] = { n: name, a: updateAngle ? s.t : old.a, ...(cval !== undefined ? { c: cval } : (old.c !== undefined ? { c: !!old.c } : {})) }; }
  const ok = commitPoints(i, pl);
  if (ok) toast(T('ptsSaved', { n: name, a: ed.mode === 'new' || updateAngle ? s.t : pl[ed.k].a }));
}
function ptDelete(i) {
  const ed = ptsEd[i]; if (!ed || ed.mode !== 'edit') return; const pl = pointsOf(i);
  if (pl.length <= 2) return toast(T('ptsMin2'));
  pl.splice(ed.k, 1); if (commitPoints(i, pl)) toast(T('ptsGone'));
}

/* ---------------- "Set limits" wizard: take the servo to one end → save point; to the other end → save point; optionally points in between ---------------- */
function setMore(on) {                  // the "More" page of the Move screen: steps, limits, direction, speed (short phones keep Move to what is needed to move)
  document.body.classList.toggle('more', !!on);
  document.querySelectorAll('.servo').forEach((el, k) => paintServo(k));
  const v = $('#v-move'); if (v) v.scrollTop = 0;
}
function syncWiz() { document.body.classList.toggle('wizing', Object.keys(wiz).length > 0); }
function wizStart(i) {
  if (!ST) return; const s = ST.s[i];
  ptsEd[i] = null; pconf[i] = null; pending[i] = null; unlocked[i] = false; clearTimeout(unlockT[i]);
  wiz[i] = { step: 1, old: [s.mn, s.mx], l1: null };
  { const [lo, hi] = calOf(s); if (s.mn > lo || s.mx < hi) { s.mn = lo; s.mx = hi; send(`lim ${i + 1} ${lo} ${hi}`).then(() => poll(true)); } }   // so it can go past the current limits (up to the calibrated stops, slowly, see holdWire)
  setMore(false); syncWiz(); paintServo(i); toast(T('wizSlow', { mn: calOf(s)[0], mx: calOf(s)[1] })); window.scrollTo(0, 0); { const v = $('#v-move'); if (v) v.scrollTop = 0; }
}
function wizMark(i) {
  const w = wiz[i], s = ST.s[i]; if (!w) return;
  if (!s.on) return toast(T('ptsLoose'));
  if (w.step === 1) { w.l1 = s.t; w.step = 2; paintServo(i); return; }
  if (w.step === 2) {
    if (Math.abs(s.t - w.l1) < 5) return toast(T('errLimDiff'));
    const lo = Math.min(w.l1, s.t), hi = Math.max(w.l1, s.t), old = pointsOf(i), oldLo = old.length ? old[0] : null, oldHi = old.length > 1 ? old[old.length - 1] : null;
    const mid = old.length > 2 ? old.slice(1, -1).filter(p => p.a > lo && p.a < hi) : [];
    const list = [{ n: oldLo ? oldLo.n : endName(i, 0), a: lo, ...(oldLo && oldLo.c !== undefined ? { c: oldLo.c } : {}) }, ...mid, { n: oldHi ? oldHi.n : endName(i, 1), a: hi, ...(oldHi && oldHi.c !== undefined ? { c: oldHi.c } : {}) }];
    w.mn = lo; w.mx = hi; w.step = 3;
    commitPoints(i, list, { confirmed: true }); toast(T('wizSaved', { n: nameOf(i), mn: lo, mx: hi })); paintServo(i);
  }
}
function wizCancel(i) {
  const w = wiz[i]; if (!w) return; delete wiz[i]; syncWiz();
  const s = ST.s[i];
  if (w.old[0] !== s.mn || w.old[1] !== s.mx) { s.mn = w.old[0]; s.mx = w.old[1]; send(`lim ${i + 1} ${w.old[0]} ${w.old[1]}`).then(() => poll(true)); }
  toast(T('wizCanceled')); paintServo(i);
}
function wizCancelAll() { Object.keys(wiz).forEach(k => { if (wiz[k] && wiz[k].step < 3) wizCancel(+k); else { delete wiz[k]; syncWiz(); } }); }

/* ---------------- coupled-limits table editor («Mais» of the shoulder and the elbow) ---------------- */
let acopEd = null;                       // unsaved draft of the table (null = follow the board)
const acopDraft = () => (acopEd || ((acopOf() || {}).t || [])).map(r => r.slice());
const acopValid = t => t.every(r => r.every(v => Number.isInteger(v) && v >= 0 && v <= 180) && r[1] <= r[2]) && new Set(t.map(r => r[0])).size === t.length && t.length <= 8;
function acopPaintAll(keepFocus) { if (!ST) return; ST.s.forEach((_, k) => { const el = document.querySelector(`.servo[data-s="${k}"]`); if (el) paintAcopEd(k, el, !keepFocus); }); }
function acopSave() {
  const t = ACOP.sorted(acopDraft()); if (!acopValid(t)) return toast(T('acopBad'));
  send('acop set ' + ACOP.fmt(t)).then(r => { if (/^ok acop/.test(r || '')) { acopEd = null; toast(T('acopSaved')); } else toast(T('acopBad')); poll(true); });
}
function acopMeasure() {
  const A = acopOf(); if (!A) return; const sh = ST.s[A.o - 1], el = ST.s[A.c - 1];
  if (!sh.on || !el.on) return toast(T('acopLoose'));
  const t = acopDraft(), o = fis(sh, sh.a), c = fis(el, el.a);
  if (t.length >= 8 && !t.some(r => r[0] === o)) return toast(T('acopFull'));
  const m = ACOP.medir(t, o, c); if (!acopValid(m.t)) return toast(T('acopBad'));
  send('acop set ' + ACOP.fmt(m.t)).then(r => {
    if (!/^ok acop/.test(r || '')) return toast(T('acopBad'));
    acopEd = null; toast(T('acopMeasured', { o, mn: m.row[1], mx: m.row[2], e: T(m.edge === 'min' ? 'acopEdgeMin' : 'acopEdgeMax') })); poll(true);
  });
}
function paintAcopEd(i, el, force) {
  const box = $('.acoped', el); if (!box) return;
  const A = acopOf(), canHave = INFO && (INFO.caps || []).includes('acop'), s = ST.s[i];
  const mine = A ? (A.o - 1 === i || A.c - 1 === i) : (canHave && (s.pin === 13 || s.pin === 26));
  if (!mine || !canHave) { box.hidden = true; box.dataset.sig = ''; return; }
  box.hidden = false;
  const t = acopDraft(), dirty = !!acopEd, paused = !!A && !A.on;
  const sig = JSON.stringify([t, dirty, paused, lang, !!A]);
  if (box.dataset.sig !== sig || force) {
    if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && !force) { /* typing: keep the inputs */ }
    else {
      box.dataset.sig = sig;
      const num = (r, c, v, lbl) => `<input type="number" inputmode="numeric" min="0" max="180" step="1" value="${v}" data-ac="${r},${c}" aria-label="${esc(lbl)}">`;
      box.innerHTML = `<div class="ed-label">${esc(T('acopH'))}</div><p class="hint small">${esc(T('acopHint'))}</p>` +
        (!A ? `<p class="hint small">${esc(T('acopOff'))}</p><button class="ghost" type="button" data-a="acreset">${esc(T('acopReset'))}</button>` : '') +
        (!A ? '' : (t.length ? `<div class="acrows"><div class="acrow ach" aria-hidden="true"><span>${esc(T('acopShoulder'))}</span><span></span><span>${esc(T('acopElbow'))}</span></div>${t.map((r, k) => `<div class="acrow" data-r="${k}"><span class="aco">${num(k, 0, r[0], T('acopShoulder'))}°</span><span class="arr" aria-hidden="true">→</span><span class="acc">${num(k, 1, r[1], T('acopElbow') + ' min')}–${num(k, 2, r[2], T('acopElbow') + ' max')}°</span>${t.length > 1 ? `<button type="button" class="acx" data-a="acdel" data-r="${k}" aria-label="${esc(T('acopDel'))}">×</button>` : '<span></span>'}</div>`).join('')}</div>`
          : `<p class="hint small">${esc(T('acopOff'))}</p>`) +
        `<p class="acnow small"></p>
        <div class="two"><button class="btn primary" type="button" data-a="acmeasure">${esc(T('acopMeasure'))}</button><button class="btn" type="button" data-a="acsave" ${dirty ? '' : 'disabled'}>${esc(T('acopSave'))}</button></div>
        <label class="switch"><input type="checkbox" data-acp ${paused ? 'checked' : ''}><span class="sw"></span><span class="t">${esc(T('acopPause'))}<small>${esc(T('acopPauseHint'))}</small></span></label>
        <button class="ghost" type="button" data-a="acreset">${esc(T('acopReset'))}</button>`);
    }
  }
  const now = $('.acnow', box);
  if (now && A) { const sh = ST.s[A.o - 1], r = ACOP.intervalo(A.t, fis(sh, sh.a)); now.textContent = T('acopNow', { o: fis(sh, sh.a), mn: r[0], mx: r[1] }); }
  const mb = $('[data-a=acmeasure]', box); if (mb) mb.disabled = !A;
  const sb = $('[data-a=acsave]', box); if (sb) sb.disabled = !dirty;
}

/* ---------------- painting ---------------- */
function paintServo(i) {
  if (!ST) return;
  const s = ST.s[i], el = document.querySelector(`.servo[data-s="${i}"]`); if (!el) return;
  const svg = $('.dial', el), loose = !s.on, w = wiz[i], fp = fprev[i], pts = pointsOf(i), two = pts.length >= 2;
  svg.classList.toggle('loose', loose);
  el.classList.toggle('nolimits', pts.length < 2); el.classList.toggle('wizing', !!w); el.dataset.wstep = w ? w.step : ''; el.classList.toggle('editing', !!ptsEd[i] || !!pconf[i]);
  let lo = s.mn, hi = s.mx;
  if (fp) { lo = fp.lo; hi = fp.hi; }
  $('.fl', svg).setAttribute('d', lo > 0 ? arc(0, lo) : '');
  $('.fr', svg).setAttribute('d', hi < 180 ? arc(hi, 180) : '');
  // coupled limits: the elbow's band is what the shoulder allows NOW; the part of its limits the shoulder takes away is hatched
  const A = acopOn(), isCot = !!A && A.c - 1 === i && !fp && !w, dyn = isCot ? rangeOf(i) : [lo, hi];
  $('.cpl', svg).setAttribute('d', isCot ? [dyn[0] > lo ? arc(lo, dyn[0]) : '', dyn[1] < hi ? arc(dyn[1], hi) : ''].join(' ').trim() : '');
  $('.band', svg).setAttribute('d', arc(dyn[0], Math.max(dyn[1], dyn[0] + 0.5)));
  const ct = $('.cpl-t', svg); ct.textContent = isCot ? T('acopLine', { mn: dyn[0], mx: dyn[1] }) : ''; svg.classList.toggle('coupled', isCot);
  // limit flags = the two outermost points (padlocked until unlocked)
  const showN = w ? (w.step === 2 ? 1 : (w.step === 3 ? 2 : 0)) : (two || fp ? 2 : 0);
  const place = (g, a, show, label) => {
    g.style.display = show ? '' : 'none'; if (!show) return;
    const p = pt(a, R - 17), q = pt(a, R + 17), h = pt(a, R + 27), v = pt(a, R - 42), ln = $('.fline', g);
    ln.setAttribute('x1', p[0].toFixed(1)); ln.setAttribute('y1', p[1].toFixed(1)); ln.setAttribute('x2', q[0].toFixed(1)); ln.setAttribute('y2', q[1].toFixed(1));
    $('.fh', g).setAttribute('transform', `translate(${h[0].toFixed(1)} ${h[1].toFixed(1)})`);
    const t = $('.fv', g); t.setAttribute('x', v[0].toFixed(1)); t.setAttribute('y', (v[1] + 5).toFixed(1)); t.textContent = a + '°';
    g.setAttribute('aria-label', label + ' ' + a + '°');
  };
  place($('.flag.fa', svg), w && w.step === 2 ? w.l1 : lo, showN >= 1, T('flagMin'));
  place($('.flag.fb', svg), hi, showN >= 2, T('flagMax'));
  const isUnl = !!unlocked[i] && !w; svg.classList.toggle('unlocked', isUnl);
  // intermediate points = marks on the band
  const mids = pts.map((p, k) => [p, k]).filter(([p, k]) => !two || (k > 0 && k < pts.length - 1));
  const msig = JSON.stringify([mids.map(m => [m[0].a, m[1]]), !!w]);
  const pms = $('.pms', svg);
  if (pms.dataset.sig !== msig) {
    pms.dataset.sig = msig;
    pms.innerHTML = w ? '' : mids.map(([p, k]) => { const c = pt(p.a, R); return `<g class="pm" data-k="${k}" transform="translate(${c[0].toFixed(1)} ${c[1].toFixed(1)})"><circle class="hit" r="15"/><circle class="pc" r="9.5"/><text y="4" text-anchor="middle">${k + 1}</text></g>`; }).join('');
  }
  pms.querySelectorAll('.pm').forEach(g => { const p = pts[+g.dataset.k]; g.classList.toggle('on', !!p && !loose && Math.abs(s.t - p.a) <= 1); });
  const pv = $('.preview', svg), pd = pending[i];
  if (pd && pd.k === 'reset') { pv.setAttribute('d', arc(0, 180, R + 18)); pv.classList.add('show'); }
  else if (pconf[i]) { pv.setAttribute('d', arc(pconf[i].lo, pconf[i].hi, R + 18)); pv.classList.add('show'); }
  else if (w && w.step === 2) { pv.setAttribute('d', arc(Math.min(w.l1, s.t), Math.max(w.l1, s.t) + (w.l1 === s.t ? 0.01 : 0), R + 18)); pv.classList.add('show'); }
  else pv.classList.remove('show');
  const k = pt(s.t); $('.knob-g', svg).style.transform = `translate(${k[0].toFixed(1)}px,${k[1].toFixed(1)}px)`;
  const real = $('.real', svg);
  if (!loose && Math.abs(s.a - s.t) >= 2) { const q = pt(s.a, R - 26); real.style.display = ''; real.setAttribute('cx', q[0] - k[0]); real.setAttribute('cy', q[1] - k[1]); } else real.style.display = 'none';
  $('.nv', svg).textContent = s.t;
  svg.setAttribute('aria-valuenow', s.t); svg.setAttribute('aria-label', nameOf(i));
  const nm = $('.s-name', el); if (document.activeElement !== nm) nm.value = nameOf(i);
  nm.placeholder = T('servoN', { n: i + 1 });
  const st = $('.s-state', el); st.textContent = (loose ? T('loose') : T('holding')) + (s.inv ? ' · ' + T('invTag') : ''); st.classList.toggle('loose', loose);
  const ln = $('.loose-note', el); ln.hidden = !loose; ln.textContent = T('looseNote');

  // first-use hints
  const showCoach = coachOn() && i === active && !w;
  const co = $('.coach', el); co.hidden = !showCoach; co.textContent = T('coach'); svg.classList.toggle('hinting', showCoach);
  const nl = $('.nolim', el); nl.hidden = !(pts.length < 2) || !!w; $('span', nl).textContent = T('nolim'); $('button', nl).textContent = T('nolimGo');

  // the two spring buttons, named by meaning
  const L = holdLabels(i), hb = el.querySelectorAll('.hold'), icons = ICONS[L.kind] || ICONS.pm;
  hb.forEach((b, n) => {
    const plus = n === 1, atLim = plus ? s.t >= dyn[1] : s.t <= dyn[0];
    if (b.dataset.kind !== L.kind) { b.dataset.kind = L.kind; $('.gl', b).innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[n]}"/></svg>`; }
    $('b', b).textContent = plus ? L.plus : L.minus;
    $('small', b).textContent = w ? '' : (atLim ? T('atLimit') : T('upTo', { a: plus ? dyn[1] : dyn[0] }));
    b.classList.toggle('atlim', atLim && !w); b.setAttribute('aria-label', (plus ? L.plus : L.minus) + (atLim && !w ? ' · ' + T('atLimit') : ''));
  });
  $('.steps [data-d="-10"]', el).disabled = s.t <= dyn[0]; $('.steps [data-d="10"]', el).disabled = s.t >= dyn[1];
  paintAcopEd(i, el);
  $('.flipbtn span', el).textContent = T('flip');
  $('[data-a=home]', el).textContent = T('goHome'); $('[data-a=release]', el).textContent = T('release');

  // preset points
  $('.pts .lab', el).textContent = T('ptsH'); $('.pts .ph2', el).textContent = T('ptsHint');
  const row = $('.pts-row', el), lockSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const psig = JSON.stringify([pts, MAXPTS(), lang, two]);
  if (row.dataset.sig !== psig) {
    row.dataset.sig = psig;
    row.innerHTML = pts.map((p, n) => { const end = two && (n === 0 || n === pts.length - 1); return `<button type="button" class="pt${end ? ' end' : ''}" data-k="${n}" aria-label="${esc(p.n)} ${p.a}°"><span class="pk">${end ? lockSvg : n + 1}</span><b>${esc(p.n)}</b><small>${p.a}°</small></button>`; }).join('') +
      (pts.length < MAXPTS() ? `<button type="button" class="pt add" data-a="ptadd"><span class="pk">+</span><b>${esc(T('ptsAdd'))}</b></button>` : '');
  }
  row.querySelectorAll('.pt[data-k]').forEach(b => { const p = pts[+b.dataset.k]; b.classList.toggle('on', !!p && !loose && Math.abs(s.t - p.a) <= 1); b.classList.toggle('out', !!p && (p.a < s.mn || p.a > s.mx)); });

  // point editor / widening confirmation
  const ed = ptsEd[i], pe = $('.ped', el);
  if (ed) {
    const sig = [ed.mode, ed.k, lang, pts.length].join('|');
    if (pe.dataset.sig !== sig) {
      pe.dataset.sig = sig;
      const cDef = ed.c === undefined ? gripActs().has(i) : !!ed.c;
      pe.innerHTML = `<div class="ped-h"><b>${esc(T(ed.mode === 'new' ? 'ptsNew' : 'ptsEdit'))}</b><span class="ped-a"></span></div>
        <input class="ped-name" type="text" maxlength="14" value="${esc(ed.name)}" aria-label="${esc(T('ptsName'))}" placeholder="${esc(T('ptsName'))}" autocomplete="off" enterkeyhint="done">
        ${ed.sug.length ? `<div class="sug">${ed.sug.map(n => `<button type="button" class="chip" data-sug="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
        <label class="switch"><input type="checkbox" data-pc ${cDef ? 'checked' : ''}><span class="sw"></span><span class="t">${esc(T('ptsCmd'))}</span></label>
        ${ed.mode === 'edit' && two && (ed.k === 0 || ed.k === pts.length - 1) ? `<p class="hint small">${esc(T('ptsIsLimit'))}</p>` : ''}
        <div class="two"><button class="btn" type="button" data-a="ptcancel">${esc(T('ptsCancel'))}</button><button class="btn primary" type="button" data-a="ptsave"></button></div>
        ${ed.mode === 'edit' ? `<div class="two">${pts.length > 2 ? `<button class="btn danger" type="button" data-a="ptdel">${esc(T('ptsDel'))}</button>` : '<span></span>'}<button class="btn sec" type="button" data-a="ptupd"></button></div>` : ''}`;
      if (ed.c === undefined) ed.c = cDef;
    }
    $('.ped-a', pe).textContent = s.t + '°';
    $('[data-a=ptsave]', pe).textContent = ed.mode === 'new' ? T('ptsSaveAt', { a: s.t }) : T('ptsSaveName');
    const up = $('[data-a=ptupd]', pe); if (up) up.textContent = T('ptsHere', { a: s.t });
    pe.hidden = false;
  } else { pe.hidden = true; pe.dataset.sig = ''; }

  const pc = pconf[i];
  let pcEl = $('.pconf', el);
  if (pc) {
    if (!pcEl) { pcEl = document.createElement('div'); pcEl.className = 'confirm pconf'; $('.ped', el).after(pcEl); }
    const sig = JSON.stringify([pc.lo, pc.hi, lang]);
    if (pcEl.dataset.sig !== sig) { pcEl.dataset.sig = sig; pcEl.innerHTML = `<p>${esc(widenText(pc))}</p><div class="two"><button class="btn" type="button" data-a="pconfno">${esc(T('cancel'))}</button><button class="btn primary" type="button" data-a="pconfok">${esc(T('ptsWidenOk'))}</button></div>`; }
  } else if (pcEl) pcEl.remove();

  // plain-language limits + direction, always on screen (and the way out when they are too narrow)
  { const ll = $('.limline', el), [clo, chi] = calOf(s), cal = clo > 0 || chi < 180, full = s.mn <= clo && s.mx >= chi;
    $('.lt', ll).textContent = (s.mn <= 0 && s.mx >= 180 ? T('limFull') : T('limNow', { mn: s.mn, mx: s.mx })) + (s.inv ? ' · ' + T('dirFlipped') : '') + (cal && !full ? ' · ' + T('calNow', { mn: clo, mx: chi }) : '');
    ll.hidden = full && !cal && !s.inv && pts.length < 2;              // «no limits yet» already says it (the banner above)
    const lf = $('.limfix', ll); lf.hidden = full; lf.textContent = cal ? T('calResetShort', { mn: clo, mx: chi }) : T('limResetShort');
    const lr = $('.limreset', el); lr.textContent = cal ? T('calReset', { mn: clo, mx: chi }) : T('limReset'); lr.hidden = full; }
  // limits row: padlock + range + wizard
  const lb = $('.lockbtn', el); lb.hidden = !two; lb.setAttribute('aria-pressed', String(isUnl)); lb.title = T(isUnl ? 'unlockedTitle' : 'lockedTitle'); lb.setAttribute('aria-label', T(isUnl ? 'unlockedTitle' : 'lockedTitle') + ' ' + T('limRange', { mn: s.mn, mx: s.mx }));
  $('.lr', lb).textContent = T('limRange', { mn: s.mn, mx: s.mx }); lb.classList.toggle('unl', isUnl);
  el.querySelector('.limrow [data-a=wiz]').textContent = T('setLimits');

  // wizard panel
  const wz = $('.wiz', el);
  if (w) {
    const sig = w.step + lang;
    if (wz.dataset.sig !== sig) {
      wz.dataset.sig = sig;
      const dots = [1, 2, 3].map(n => `<i class="${n < w.step ? 'done' : n === w.step ? 'on' : ''}"></i>`).join('');
      wz.innerHTML = `<div class="wsteps" aria-hidden="true">${dots}</div>
        <p class="wk">${esc(T('wizStep', { n: w.step }))} · ${esc(T('wiz' + w.step + 'T'))}</p>
        <p class="wb">${esc(T('wiz' + w.step, { name: nameOf(i), mn: w.mn, mx: w.mx }))}</p>` +
        (w.step < 3 ? `<button class="btn primary big" type="button" data-a="wizmark"></button><div class="wiz-aux"><button type="button" class="flip" data-a="flip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 20V5M8 5 4.5 8.5M8 5l3.5 3.5M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5"/></svg><span>${esc(T('flip'))}</span></button><button class="ghost" type="button" data-a="wizcancel">${esc(T('wizCancel'))}</button></div><p class="flip-hint">${esc(T('flipHint', { a: holdLabels(i).plus }))}</p>`
          : `<div class="two"><button class="btn sec" type="button" data-a="wizmid">${esc(T('wizMid'))}</button><button class="btn primary" type="button" data-a="wizdone">${esc(T('wizDone'))}</button></div>`);
    }
    const mb = $('[data-a=wizmark]', wz); if (mb) mb.textContent = T('wiz' + w.step + 'Btn', { a: s.t });
    wz.hidden = false;
  } else { wz.hidden = true; wz.dataset.sig = ''; }

  // more options
  $('.cal .lbl', el).textContent = T('calibrate');
  $('.cal .chips', el).textContent = s.mn + '–' + s.mx + '°' + (s.inv ? ' · ⇅ ' + T('invTag') : '');
  const mt = $('.moretg .mt', el), mOn = document.body.classList.contains('more');
  mt.textContent = T(mOn ? 'moreBack' : 'moreTg'); $('.moretg', el).setAttribute('aria-expanded', String(mOn)); $('.moretg', el).setAttribute('aria-label', T(mOn ? 'moreBack' : 'calibrate'));
  $('[data-a=sethome]', el).innerHTML = `${esc(T('setHome'))}<small>${esc(T('homeAt', { a: s.h }))}</small>`;
  $('[data-a=reset]', el).textContent = T('reset');
  const inv = $('input[data-a=inv]', el); inv.checked = !!s.inv;
  $('.cal .switch .t', el).innerHTML = `${esc(T('invert'))}<small>${esc(T('invertHint'))}</small>`;
  const sp = $('.ptsp', el); $('.ed-label', sp).textContent = T('ptsSpeed');
  sp.querySelectorAll('[data-psp]').forEach((b, n) => { b.textContent = T(['ptsSpNormal', 'ptsSpFast', 'ptsSpJump'][n]); b.setAttribute('aria-pressed', String(+b.dataset.psp === ptSpeed())); });
  let mx = $('.pmax', el);
  if (!mx) { mx = document.createElement('div'); mx.className = 'pmax trow'; sp.after(mx); }
  mx.innerHTML = `<span>${esc(T('ptsMax'))}</span><div class="gain"><button type="button" data-pmax="-1" aria-label="−">−</button><span>${MAXPTS()}</span><button type="button" data-pmax="1" aria-label="+">+</button></div>`;
  const cf = $('.confirm:not(.pconf)', el);
  if (pd && pd.k !== 'min') {
    const txt = pd.k === 'reset' ? T('cReset', { n: nameOf(i) }) : T('cHome', { n: nameOf(i), a: pd.v });
    const sig = pd.k + pd.v + lang;
    if (cf.dataset.sig !== sig) { cf.dataset.sig = sig; cf.innerHTML = `<p>${esc(txt)}</p><div class="two"><button class="btn" data-a="cancel">${esc(T('cancel'))}</button><button class="btn primary" data-a="ok">${esc(T('confirm'))}</button></div>`; }
    cf.hidden = false;
  } else { cf.hidden = true; cf.dataset.sig = ''; }
  const pb = document.querySelector(`#picker [data-p="${i}"]`);
  if (pb) { $('.pn', pb).textContent = nameOf(i); const pa = $('.pa', pb); pa.textContent = loose ? '–' : s.t + '°'; pa.classList.toggle('loose', loose);
    $('.mini .b', pb).setAttribute('d', marc(dyn[0], Math.max(dyn[1], dyn[0] + 0.5))); const kk = $('.mini .k', pb), a = s.t * Math.PI / 180; kk.setAttribute('cx', (30 - 24 * Math.cos(a)).toFixed(1)); kk.setAttribute('cy', (30 - 24 * Math.sin(a)).toFixed(1)); pb.classList.toggle('loose', loose); }
}

function ingest(d) {
  const first = !ST, was = N();
  if (ST && ST.s.length === d.s.length) for (let i = 0; i < d.s.length; i++) { if (flipping[i]) d.s[i] = ST.s[i]; else if (drag[i]) d.s[i].t = ST.s[i].t; else if (typeof padHolds === 'function' && padHolds(i)) d.s[i].t = ST.s[i].t; }
  ST = d;
  if (d.s.length !== builtN) { build(); }
  normalizePoints();
  for (let i = 0; i < N(); i++) paintServo(i);
  paintSpeed(); paintLists(); paintPhoto();
  if (view === 'pad') paintPad(); if (view === 'cfg') paintCfg();
  if (first) { $('#poseName').placeholder = T('posePh'); if (!$('#poseName').value) $('#poseName').value = T('poseDefault', { n: nextPoseNo() }); }
}

/* ---------------- speed ---------------- */
function paintSpeed() {
  const seg = $('#speedSeg'); const v = ST.vel;
  if (!seg.children.length) {
    SPEEDS.forEach(([k, ms]) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.ms = ms; b.addEventListener('click', () => { ST.vel = ms; paintSpeed(); send('vel ' + ms); }); seg.appendChild(b); });
  }
  [...seg.children].forEach((b, i) => { b.textContent = T(SPEEDS[i][0]); b.setAttribute('aria-pressed', String(+b.dataset.ms === v)); });
  $('#speedTxt').textContent = v === 0 ? T('speedJump') : T('speedTxt', { ms: v });
}

/* ---------------- poses & sequences ---------------- */
const nextPoseNo = () => { const ids = ST && ST.p.length ? Math.max(...ST.p.map(p => p.id)) : 0; return ids + 1; };
let lastLists = '';
function paintLists() {
  const sig = JSON.stringify([ST.p, ST.q, ST.seq, lang, favs(), ST.s.map(s => s.n), N(), builder, [...document.querySelectorAll('.rows .x.sure')].map(b => b.dataset.k)]);
  if (sig === lastLists) return; lastLists = sig;
  const pl = $('#poseList');
  if (!ST.p.length) pl.innerHTML = `<li class="empty">${esc(T('noPoses'))}</li>`;
  else pl.innerHTML = ST.p.map(p => `<li><div class="main"><div class="nm">${esc(p.n)}</div><div class="meta">${p.a.map(a => a < 0 ? '–' : a + '°').join(' · ')}</div></div>
    <button class="x star${favs().includes(p.id) ? ' on' : ''}" data-pfav="${p.id}" aria-pressed="${favs().includes(p.id)}" aria-label="${esc(T('fav'))}" title="${esc(T('fav'))}">${favs().includes(p.id) ? '★' : '☆'}</button>
    <button class="btn primary go" data-pgo="${p.id}">${esc(T('go'))}</button><button class="x" data-pdel="${p.id}" data-k="p${p.id}">${esc(T('del'))}</button></li>`).join('');
  const ql = $('#seqList');
  const pname = id => { const p = ST.p.find(x => x.id === id); return p ? p.n : '?'; };
  if (!ST.q.length) ql.innerHTML = `<li class="empty">${esc(T('noSeqs'))}</li>`;
  else ql.innerHTML = ST.q.map(q => { const run = ST.seq.run === q.id;
    return `<li class="seq ${run ? 'run' : ''}"><div class="main"><div class="nm">${esc(q.n)}${q.l ? ' ↻' : ''}</div><div class="meta">${run ? esc(T('running') + ' · ' + T('stepOf', { a: ST.seq.step + 1, b: q.st.length })) : esc(q.st.map(s => pname(s[0])).join(' → '))}</div></div>
    ${run ? `<button class="btn danger go" data-sstop="1">${esc(T('stop'))}</button>` : `<button class="btn primary go" data-splay="${q.id}">${esc(T('play'))}</button>`}
    <button class="x" data-sedit="${q.id}">${esc(T('edit'))}</button><button class="x" data-sdel="${q.id}" data-k="s${q.id}">${esc(T('del'))}</button></li>`; }).join('');
  paintBuilder();
}
function paintBuilder() {
  const b = $('#builderBody'), sum = $('#builder summary span');
  sum.textContent = builder.id ? T('editSeq') : T('newSeq');
  if (b.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // don't steal focus while typing
  if (!ST.p.length) { b.innerHTML = `<p class="hint">${esc(T('needPoses'))}</p>`; return; }
  const opts = sel => ST.p.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.n)}</option>`).join('');
  b.innerHTML = `<input type="text" id="bName" maxlength="16" placeholder="${esc(T('seqName'))}" value="${esc(builder.name)}" autocomplete="off">` +
    builder.steps.map((s, k) => `<div class="bstep"><span class="i">${k + 1}</span><select data-bs="${k}">${opts(s.pid)}</select>
      <div class="hold"><button type="button" data-bh="${k}" data-d="-1" aria-label="−">−</button><span>${(s.ms / 1000).toFixed(1)} s</span><button type="button" data-bh="${k}" data-d="1" aria-label="+">+</button></div>
      <button class="rm" type="button" data-brm="${k}" aria-label="${esc(T('del'))}">×</button></div>`).join('') +
    `<button class="btn" type="button" id="bAdd">+ ${esc(T('addStep'))}</button>
     <label class="switch"><input type="checkbox" id="bLoop" ${builder.loop ? 'checked' : ''}><span class="sw"></span><span class="t">${esc(T('loop'))}</span></label>
     <button class="btn primary" type="button" id="bSave">${esc(T('seqSave'))}</button>`;
}

function wireLists() {
  $('#poseForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!ST) return; if (!ST.s.some(s => s.on)) return toast(T('needActive'));
    if (ST.p.length >= 16) return toast(T('poseFull'));
    const inp = $('#poseName'); let n = (inp.value.trim() || T('poseDefault', { n: nextPoseNo() })).slice(0, 16);
    for (let k = 2; ST.p.some(p => p.n.toLowerCase() === n.toLowerCase()); k++) n = n.replace(/ \d+$/, '').slice(0, 13) + ' ' + k;
    await send('pose save ' + n); await poll(true);
    toast(T('savedPose', { n })); inp.value = T('poseDefault', { n: nextPoseNo() }); inp.blur();
  });
  $('#v-poses').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    const d = t.dataset;
    if (d.pgo) { await send('pose go ' + d.pgo); poll(true); }
    else if (d.pfav) { const f = favs(), id = +d.pfav; setFavs(f.includes(id) ? f.filter(x => x !== id) : f.concat(id)); lastLists = ''; paintLists(); }
    else if (d.pdel || d.sdel) {
      if (t.classList.contains('sure')) { await send(d.pdel ? 'pose del ' + d.pdel : 'seq del ' + d.sdel); poll(true); }
      else { t.classList.add('sure'); t.textContent = T('sure'); lastLists = ''; setTimeout(() => { t.classList.remove('sure'); t.textContent = T('del'); lastLists = ''; }, 3000); }
    }
    else if (d.splay) { await send('seq play ' + d.splay); poll(true); }
    else if (d.sstop) { await send('seq stop'); poll(true); }
    else if (d.sedit) { const q = ST.q.find(x => x.id === +d.sedit); builder = { id: q.id, name: q.n, loop: !!q.l, steps: q.st.map(s => ({ pid: s[0], ms: s[1] })) }; $('#builder').open = true; lastLists = ''; paintLists(); $('#builder').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (t.id === 'bAdd') { syncBuilder(); builder.steps.push({ pid: ST.p[0].id, ms: 1000 }); lastLists = ''; paintLists(); }
    else if (d.brm !== undefined) { syncBuilder(); builder.steps.splice(+d.brm, 1); lastLists = ''; paintLists(); }
    else if (d.bh !== undefined) { syncBuilder(); const s = builder.steps[+d.bh]; s.ms = clamp(s.ms + 500 * +d.d, 0, 30000); lastLists = ''; paintLists(); }
    else if (t.id === 'bSave') {
      syncBuilder(); if (!builder.steps.length) return toast(T('seqNeed2'));
      const name = (builder.name.trim() || T('newSeq')).slice(0, 16);
      await send(`seq save ${builder.id}|${builder.loop ? 1 : 0}|${name}|${builder.steps.map(s => s.pid + ':' + s.ms).join(',')}`);
      toast(T('savedSeq', { n: name })); builder = { id: 0, name: '', loop: false, steps: [] }; $('#builder').open = false; lastLists = ''; poll(true);
    }
  });
  $('#v-poses').addEventListener('change', e => { if (e.target.dataset.bs !== undefined) { syncBuilder(); } });
  $('#builder').addEventListener('toggle', () => { if ($('#builder').open && !builder.steps.length && ST && ST.p.length) { builder.steps.push({ pid: ST.p[0].id, ms: 1000 }); lastLists = ''; paintLists(); } });
}
function syncBuilder() {
  const n = $('#bName'); if (n) builder.name = n.value;
  const l = $('#bLoop'); if (l) builder.loop = l.checked;
  document.querySelectorAll('select[data-bs]').forEach(s => { builder.steps[+s.dataset.bs].pid = +s.value; });
}


/* ---------------- robot extras (/info, /ui, /foto) and the photo strip ---------------- */
async function loadExtras() {
  try { INFO = await (await xfetch('/info', { cache: 'no-store' })).json(); } catch (e) {}
  try { UIX = await (await xfetch('/ui', { cache: 'no-store' })).json(); } catch (e) { UIX = {}; }
  try { PHOTO = await (await xfetch('/foto', { cache: 'no-store' })).text(); } catch (e) { PHOTO = ''; }
  if (!PHOTO.startsWith('data:image/')) PHOTO = '';
  document.title = UIX.nome ? UIX.nome + ' · Marioneta' : 'Marioneta';
  ptsReady.ui = true; normalizePoints(); if (ST) for (let i = 0; i < N(); i++) paintServo(i);
  paintPhoto(); paintPad(); if (view === 'cfg') paintCfg(true);
}
let uixTimer = 0;
function saveUIX() { clearTimeout(uixTimer); uixTimer = setTimeout(() => { xfetch('/ui', { method: 'POST', body: JSON.stringify(UIX) }).catch(() => {}); }, 350); }
function dotsHTML(editable) {
  const pf = UIX.posFoto || {};
  return Object.keys(pf).filter(k => +k >= 1 && +k <= N()).map(k => `<button type="button" class="dot${+k - 1 === active ? ' on' : ''}" data-dot="${+k - 1}" style="left:${(pf[k].x * 100).toFixed(2)}%;top:${(pf[k].y * 100).toFixed(2)}%" aria-label="${esc(nameOf(+k - 1))}"><span>${k}</span></button>`).join('');
}
let photoSig = '', photoOpen = (() => { try { return localStorage.getItem('marioneta.fotoAberta') === '1'; } catch (e) { return false; } })();
function paintPhoto() {
  const box = $('#photoStrip'); if (!box) return;
  const show = !!PHOTO && N() > 0;
  box.hidden = !show; if (!show) { photoSig = ''; return; }
  const sig = PHOTO.length + '|' + JSON.stringify(UIX.posFoto || {}) + '|' + active + '|' + N() + '|' + ST.s.map(s => s.n).join() + '|' + lang + '|' + photoOpen;
  if (sig === photoSig) return; photoSig = sig;
  if (!box.firstChild || box.dataset.src !== String(PHOTO.length)) {
    box.dataset.src = String(PHOTO.length);
    const img = new Image(); img.alt = ''; img.onload = () => { box.style.setProperty('--ratio', img.naturalWidth / img.naturalHeight); };
    img.src = PHOTO;
    box.innerHTML = '<button type="button" class="ph-toggle" aria-expanded="false"><img class="th" alt=""><span class="pt2"><b></b><small></small></span><i class="chev" aria-hidden="true"></i></button><div class="ph"></div>';
    $('.th', box).src = PHOTO; $('.ph', box).appendChild(img);
    $('.ph', box).insertAdjacentHTML('beforeend', '<div class="dots"></div>');
  }
  box.classList.toggle('open', photoOpen);
  const tg = $('.ph-toggle', box); tg.setAttribute('aria-expanded', String(photoOpen));
  $('b', tg).textContent = T('photoTitle'); $('small', tg).textContent = T('photoSub');
  $('.dots', box).innerHTML = dotsHTML();
}
document.addEventListener('click', e => {
  const tg = e.target.closest('#photoStrip .ph-toggle');
  if (tg) { photoOpen = !photoOpen; try { localStorage.setItem('marioneta.fotoAberta', photoOpen ? '1' : '0'); } catch (err) {} photoSig = ''; paintPhoto(); return; }
  const d = e.target.closest('#photoStrip [data-dot]'); if (!d) return;
  active = +d.dataset.dot; paintActive(); paintPhoto();
  const el = document.querySelector(`.servo[data-s="${active}"]`);
  if (el && matchMedia('(min-width:900px)').matches) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
});

/*ACOP*/
/*IK*/
/*TILT*/
/*CTRL*/
/*PAD*/
/*CONFIG*/

/* ---------------- chrome ---------------- */
function setView(v) {
  const was = view; view = v;
  if (was === 'move' && v !== 'move') { wizCancelAll(); stopHolds(); }
  document.body.dataset.view = v;
  $('#v-move').hidden = v !== 'move'; $('#v-poses').hidden = v !== 'poses';
  $('#v-pad').hidden = v !== 'pad'; document.body.classList.toggle('padmode', v === 'pad');
  $('#v-cfg').hidden = v !== 'cfg'; $('#cfgBtn').classList.toggle('on', v === 'cfg');
  if (v === 'cfg') paintCfg(true);
  if (v === 'pad') { paintPad(); padStart(); } else if (was === 'pad') padStop();
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === v));
  if (v !== 'pad') window.scrollTo(0, 0);
}
let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), Math.max(2400, msg.length * 55)); }
function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-ia]').forEach(el => el.setAttribute('aria-label', T(el.dataset.ia)));
  document.querySelectorAll('[data-i]').forEach(el => { if (!el.closest('.dial')) el.textContent = T(el.dataset.i); });
  $('#lang').innerHTML = lang === 'pt' ? '<b>PT</b> · EN' : 'PT · <b>EN</b>';
  $('#poseName').placeholder = T('posePh');
  $('#connTxt').textContent = online === null ? T('connecting') : online ? onTxt() : T('offline');
  if (online === false) $('#offNote').innerHTML = offText();
  paintBt();
  $('#padConn span').textContent = online === null ? T('connecting') : online ? onTxt() : T('offline');
  if (ST) { for (let i = 0; i < N(); i++) paintServo(i); paintSpeed(); lastLists = ''; paintLists(); paintPad(); $('#padPoses').dataset.sig = ''; paintPad(); paintPhoto(); if (view === 'cfg') paintCfg(true); }
}

/* ---------------- theme: dark (the Atlas default) or light ---------------- */
function currentTema() { return document.documentElement.dataset.tema === 'claro' ? 'claro' : 'escuro'; }
function setTema(t) {
  if (t === 'claro') document.documentElement.dataset.tema = 'claro'; else delete document.documentElement.dataset.tema;
  try { localStorage.setItem('marioneta.tema', t); } catch (e) {}
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'claro' ? '#fafafc' : '#161616';
}

/* ---------------- boot ---------------- */
// browsers without dynamic viewport units (dvh): the unit is the real inner height / 100, kept up to date
if (!(window.CSS && CSS.supports && CSS.supports('height', '1dvh'))) {
  const fixU = () => document.documentElement.style.setProperty('--u', (window.innerHeight / 100) + 'px');
  fixU(); addEventListener('resize', fixU); addEventListener('orientationchange', fixU);
}
wireLists(); padInit(); cfgInit(); applyLang(); setView('move');
loadExtras();
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
$('#stop').addEventListener('click', stopAll);
$('#cfgBtn').addEventListener('click', () => setView(view === 'cfg' ? 'move' : 'cfg'));
$('#lang').addEventListener('click', () => { lang = lang === 'pt' ? 'en' : 'pt'; try { localStorage.setItem('braco.lang', lang); } catch (e) {} lastLists = ''; applyLang(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(true); });
poll(true);
})();

/* 2.5.1 (16/12): full screen on the first touch, to use the whole phone screen. Browsers only allow it from a user gesture. */
(() => {
  const el = document.documentElement;
  if (!el.requestFullscreen) return;
  const go = () => {
    if (document.fullscreenElement) return;
    el.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      try { screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}); } catch (_) {}
    }).catch(() => {});
  };
  document.addEventListener('pointerup', go, { once: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.addEventListener('pointerup', go, { once: true, capture: true }); });
})();
