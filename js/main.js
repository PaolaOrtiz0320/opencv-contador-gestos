import { distance, eyeAspectRatio, mouthAspectRatio, browMovement } from './utils.js';

// --- DOM elements ---
const video = document.getElementById('video');   // video de la cámara
const canvas = document.getElementById('overlay'); // canvas para dibujar resultados
const ctx = canvas.getContext('2d');
let camera = null;

// Elementos para mostrar conteos
const eyeCountEl = document.getElementById('eye-count');
const eyebrowCountEl = document.getElementById('eyebrow-count');
const mouthCountEl = document.getElementById('mouth-count');

// Botones
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const saveBtn = document.getElementById('save-btn');

// --- Conteos ---
let eyeCount = 0;
let eyebrowCount = 0;
let mouthCount = 0;

// --- Flags (para evitar falsos positivos o contar de más) ---
let blinkCooldown = false; // previene que un parpadeo cuente doble
let browCooldown = false;  // previene que el mismo movimiento de ceja cuente varias veces
let mouthOpen = false;     // estado actual de la boca (abierta/cerrada)
let browUp = false;        // estado actual de las cejas (arriba/normal)

// --- Historiales para suavizar movimientos ---
let earHistory = [];
const EAR_HISTORY_LEN = 5; // suaviza parpadeo
let mouthHistory = [];
const MOUTH_HISTORY_LEN = 3; // suaviza boca
let browHistory = [];
const BROW_HISTORY_LEN = 4;  // suaviza cejas

// --- Línea base para calibración inicial ---
let browBaseline = null;  // altura inicial de cejas
let baselineEAR = null;   // EAR inicial para parpadeo
let calibrationFrames = 30; // nº de frames para calibrar automáticamente
let calibrationCount = 0;   // contador de frames ya calibrados

// --- Cálculo EAR (Eye Aspect Ratio) ---
function getEAR(landmarks, left = true) {
    // índices de los landmarks de ojos
    const p = left ? [33,160,158,133,153,144] : [362,385,387,263,373,380];
    const A = distance(landmarks[p[1]], landmarks[p[5]]);
    const B = distance(landmarks[p[2]], landmarks[p[4]]);
    const C = distance(landmarks[p[0]], landmarks[p[3]]);
    return (A+B)/(2*C); // EAR = (distancia vertical) / (distancia horizontal)
}

// EAR suavizado con historial
function getEARSmooth(landmarks) {
    const avg = (getEAR(landmarks,true)+getEAR(landmarks,false))/2;
    earHistory.push(avg);
    if(earHistory.length > EAR_HISTORY_LEN) earHistory.shift();
    return earHistory.reduce((a,b)=>a+b,0)/earHistory.length;
}

// Boca: ratio suavizado
function getMouthOpennessSmooth(landmarks) {
    const ratio = mouthAspectRatio(landmarks[13], landmarks[14]) / distance(landmarks[78], landmarks[308]);
    mouthHistory.push(ratio);
    if(mouthHistory.length > MOUTH_HISTORY_LEN) mouthHistory.shift();
    return mouthHistory.reduce((a,b)=>a+b,0)/mouthHistory.length;
}

// Cejas: diferencia de altura relativa a los ojos
function getBrowMovementSmooth(landmarks) {
    // puntos de cejas y ojos
    const leftBrow = [70,63,105];
    const rightBrow = [300,293,334];
    const leftEye = [159,145];
    const rightEye = [386,374];

    // promedio de posiciones Y
    const leftBrowY = leftBrow.reduce((sum,i)=>sum+landmarks[i].y,0)/leftBrow.length;
    const rightBrowY = rightBrow.reduce((sum,i)=>sum+landmarks[i].y,0)/rightBrow.length;
    const leftEyeY = leftEye.reduce((sum,i)=>sum+landmarks[i].y,0)/leftEye.length;
    const rightEyeY = rightEye.reduce((sum,i)=>sum+landmarks[i].y,0)/rightEye.length;

    // altura cejas relativa al ojo
    let browHeight = ((leftEyeY-leftBrowY)+(rightEyeY-rightBrowY))/2;
    const eyeDist = distance(landmarks[leftEye[0]], landmarks[rightEye[0]]);
    browHeight /= eyeDist;

    // calibración inicial de baseline
    if(calibrationCount < calibrationFrames){
        if(!browBaseline) browBaseline = browHeight;
        browBaseline = (browBaseline*calibrationCount + browHeight)/(calibrationCount+1);
        calibrationCount++;
    }

    // suavizar con historial
    browHistory.push(browHeight);
    if(browHistory.length > BROW_HISTORY_LEN) browHistory.shift();
    const avgBrow = browHistory.reduce((a,b)=>a+b,0)/browHistory.length;

    return avgBrow - browBaseline; // diferencia con baseline
}

// --- Procesamiento de resultados de MediaPipe ---
function onResults(results){
    if(!results.multiFaceLandmarks || results.multiFaceLandmarks.length===0){
        return; // si no hay rostro detectado, salir
    }

    const landmarks = results.multiFaceLandmarks[0];

    // --- Dibujar rostro y features ---
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(results.image,0,0,canvas.width,canvas.height);

    // dibujar facemesh (ligero)
    drawConnectors(ctx, landmarks, FACEMESH_TESSELATION, {color:'#C0C0C030', lineWidth:1});
    // colores por cada gesto
    drawConnectors(ctx, landmarks, FACEMESH_LEFT_EYE, {color:'#ff0000'});  
    drawConnectors(ctx, landmarks, FACEMESH_RIGHT_EYE, {color:'#ff0000'}); // 👁️ rojo
    drawConnectors(ctx, landmarks, FACEMESH_LIPS, {color:'#00ffff'});     // 👄 cian
    drawConnectors(ctx, landmarks, FACEMESH_LEFT_EYEBROW, {color:'#0000ff'}); 
    drawConnectors(ctx, landmarks, FACEMESH_RIGHT_EYEBROW, {color:'#0000ff'}); // 👑 azul

    // --- Parpadeos ---
    const earSmooth = getEARSmooth(landmarks);
    if(calibrationCount < calibrationFrames){
        if(!baselineEAR) baselineEAR = earSmooth;
        baselineEAR = (baselineEAR*calibrationCount + earSmooth)/(calibrationCount+1);
    }

    if(baselineEAR && earSmooth < baselineEAR*0.70 && !blinkCooldown){
        eyeCount++;
        eyeCountEl.textContent = eyeCount;
        blinkCooldown = true;
        setTimeout(()=>blinkCooldown=false, 250);
    }

    // --- Cejas ---
    const browMove = getBrowMovementSmooth(landmarks);
    if(calibrationCount>=calibrationFrames){
        const browThreshold = 0.015; // sensibilidad
        if(browMove > browThreshold && !browUp && !browCooldown){
            eyebrowCount++;
            eyebrowCountEl.textContent = eyebrowCount;
            browUp = true;
            browCooldown = true;
            setTimeout(()=>browCooldown=false,300);
        } else if(browMove < browThreshold*0.5 && browUp){
            browUp = false;
        }
    } else {
        browUp = false;
    }

    // --- Boca ---
    const mouthSmooth = getMouthOpennessSmooth(landmarks);
    if(mouthSmooth > 0.32 && !mouthOpen){
        mouthCount++;
        mouthCountEl.textContent = mouthCount;
        mouthOpen = true;
        mouthCountEl.textContent = mouthCount;
    } else if(mouthSmooth <= 0.28 && mouthOpen){
        mouthOpen = false;
    }
}

// --- Iniciar cámara ---
startBtn.addEventListener('click', ()=>{
    const faceMesh = new FaceMesh({
        locateFile:(file)=>`https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`
    });
    faceMesh.setOptions({
        maxNumFaces:1,
        refineLandmarks:true,
        minDetectionConfidence:0.5,
        minTrackingConfidence:0.5
    });
    faceMesh.onResults(onResults);

    // cámara de MediaPipe
    camera = new Camera(video,{
        width:320,
        height:240,
        onFrame: async()=>await faceMesh.send({image:video})
    });
    camera.start();
});

// --- Detener cámara ---
stopBtn.addEventListener('click', ()=>{
    if(camera) camera.stop();
    ctx.clearRect(0,0,canvas.width,canvas.height);
});


// --- Guardar conteo en JSON ---
saveBtn.addEventListener('click', ()=>{
    const data = {eyeCount, eyebrowCount, mouthCount};
    const jsonStr = JSON.stringify(data,null,2);
    const blob = new Blob([jsonStr], {type:"application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conteo_gestos_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    // reiniciar conteos después de guardar
    eyeCount=0; eyebrowCount=0; mouthCount=0;
    eyeCountEl.textContent = eyeCount;
    eyebrowCountEl.textContent = eyebrowCount;
    mouthCountEl.textContent = mouthCount;
});
