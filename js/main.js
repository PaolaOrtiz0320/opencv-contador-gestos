import { distance, eyeAspectRatio, mouthAspectRatio, browMovement } from './utils.js';

// --- DOM ---
const video = document.getElementById('video');
const canvas = document.getElementById('overlay');
const ctx = canvas.getContext('2d');
let camera = null;

const eyeCountEl = document.getElementById('eye-count');
const eyebrowCountEl = document.getElementById('eyebrow-count');
const mouthCountEl = document.getElementById('mouth-count');

const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const saveBtn = document.getElementById('save-btn');

// --- Conteos ---
let eyeCount = 0;
let eyebrowCount = 0;
let mouthCount = 0;

// --- Flags ---
let blinkCooldown = false;
let browCooldown = false;
let mouthOpen = false;
let browUp = false;

// --- Historial ---
let eyeHistory = [];
const EYE_HISTORY_LEN = 3;
let mouthHistory = [];
const MOUTH_HISTORY_LEN = 3;
let browHistory = [];
const BROW_HISTORY_LEN = 8;

// --- Línea base cejas ---
let browBaseline = null;
let calibrationFrames = 30;
let calibrationCount = 0;

// --- Funciones ---
function getEAR(landmarks, left = true) {
    const p = left ? [33,160,158,133,153,144] : [362,385,387,263,373,380];
    const A = distance(landmarks[p[1]], landmarks[p[5]]);
    const B = distance(landmarks[p[2]], landmarks[p[4]]);
    const C = distance(landmarks[p[0]], landmarks[p[3]]);
    return (A+B)/(2*C);
}

function getEARSmooth(landmarks) {
    const avg = (getEAR(landmarks,true)+getEAR(landmarks,false))/2;
    eyeHistory.push(avg);
    if(eyeHistory.length > EYE_HISTORY_LEN) eyeHistory.shift();
    return eyeHistory.reduce((a,b)=>a+b,0)/eyeHistory.length;
}

function getMouthOpennessSmooth(landmarks) {
    const ratio = mouthAspectRatio(landmarks[13], landmarks[14])/distance(landmarks[78], landmarks[308]);
    mouthHistory.push(ratio);
    if(mouthHistory.length > MOUTH_HISTORY_LEN) mouthHistory.shift();
    return mouthHistory.reduce((a,b)=>a+b,0)/mouthHistory.length;
}

function getBrowMovementSmooth(landmarks) {
    const leftBrow = [70,63,105];
    const rightBrow = [300,293,334];
    const leftEye = [159,145];
    const rightEye = [386,374];

    const leftBrowY = leftBrow.reduce((sum,i)=>sum+landmarks[i].y,0)/leftBrow.length;
    const rightBrowY = rightBrow.reduce((sum,i)=>sum+landmarks[i].y,0)/rightBrow.length;
    const leftEyeY = leftEye.reduce((sum,i)=>sum+landmarks[i].y,0)/leftEye.length;
    const rightEyeY = rightEye.reduce((sum,i)=>sum+landmarks[i].y,0)/rightEye.length;

    let browHeight = ((leftEyeY-leftBrowY)+(rightEyeY-rightBrowY))/2;
    const eyeDist = distance(landmarks[leftEye[0]], landmarks[rightEye[0]]);
    browHeight /= eyeDist;

    // Calibración inicial
    if(calibrationCount < calibrationFrames){
        if(!browBaseline) browBaseline = browHeight;
        browBaseline = (browBaseline*calibrationCount + browHeight)/(calibrationCount+1);
        calibrationCount++;
    }

    browHistory.push(browHeight);
    if(browHistory.length > BROW_HISTORY_LEN) browHistory.shift();
    const avgBrow = browHistory.reduce((a,b)=>a+b,0)/browHistory.length;

    if(calibrationCount>=calibrationFrames && !browUp){
        browBaseline = browBaseline*0.95 + avgBrow*0.05;
    }

    return avgBrow - browBaseline;
}

function isFaceFrontal(landmarks){
    const leftEye = landmarks[33];
    const rightEye = landmarks[263];
    const noseTip = landmarks[1];
    const noseCenter = (leftEye.x+rightEye.x)/2;
    const offset = Math.abs(noseTip.x - noseCenter);
    return offset < 0.02;
}

// --- POST a API ---
async function postGesture() {
    const payload = {
        parpadeo: eyeCount,
        cejas: eyebrowCount,
        boca: mouthCount,
        fecha_hora: new Date().toISOString()
    };
    try {
        await fetch('https://68b8997fb71540504328aae2.mockapi.io/api/v1/gestos', {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify(payload)
        });
    } catch(e){
        console.error('Error al enviar datos a la API:', e);
    }
}

// --- Procesamiento ---
function onResults(results){
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(results.image,0,0,canvas.width,canvas.height);

    if(!results.multiFaceLandmarks || results.multiFaceLandmarks.length===0) return;
    const landmarks = results.multiFaceLandmarks[0];

    // Dibujos
    drawConnectors(ctx, landmarks, FACEMESH_TESSELATION, {color:'#C0C0C070', lineWidth:1});
    drawConnectors(ctx, landmarks, FACEMESH_LEFT_EYE, {color:'#FF3030'});
    drawConnectors(ctx, landmarks, FACEMESH_RIGHT_EYE, {color:'#FF3030'});
    drawConnectors(ctx, landmarks, FACEMESH_LIPS, {color:'#00FFFF'});
    drawConnectors(ctx, landmarks, FACEMESH_LEFT_EYEBROW, {color:'#3b82f6'});
    drawConnectors(ctx, landmarks, FACEMESH_RIGHT_EYEBROW, {color:'#3b82f6'});

    // Parpadeos
    const earSmooth = getEARSmooth(landmarks);
    if(earSmooth < 0.25 && !blinkCooldown){
        eyeCount++;
        eyeCountEl.textContent = eyeCount;
        blinkCooldown = true;
        postGesture(); // enviar a API
        setTimeout(()=>blinkCooldown=false,300);
    }

    // Cejas
    const browMove = getBrowMovementSmooth(landmarks);
    if(isFaceFrontal(landmarks) && calibrationCount>=calibrationFrames){
        const browThreshold = 0.01;
        if(browMove > browThreshold && !browUp && !browCooldown){
            eyebrowCount++;
            eyebrowCountEl.textContent = eyebrowCount;
            browUp = true;
            browCooldown = true;
            postGesture(); // enviar a API
            setTimeout(()=>browCooldown=false,400);
        } else if(browMove < browThreshold*0.7 && browUp){
            browUp = false;
        }
    } else {
        browUp = false;
    }

    // Boca
    const mouthSmooth = getMouthOpennessSmooth(landmarks);
    if(mouthSmooth > 0.35 && !mouthOpen){
        mouthCount++;
        mouthCountEl.textContent = mouthCount;
        mouthOpen = true;
        postGesture(); // enviar a API
    } else if(mouthSmooth <= 0.32 && mouthOpen){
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

    camera = new Camera(video,{
        onFrame: async()=>await faceMesh.send({image:video}),
        width:640,
        height:480
    });
    camera.start();
});

// --- Detener cámara ---
stopBtn.addEventListener('click', ()=>{
    if(camera) camera.stop();
    ctx.clearRect(0,0,canvas.width,canvas.height);
});

// --- Guardar conteo manual ---
saveBtn.addEventListener('click', ()=>{
    const data = {eyeCount, eyebrowCount, mouthCount};
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], {type:"application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conteo_gestos_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    eyeCount=0; eyebrowCount=0; mouthCount=0;
    eyeCountEl.textContent = eyeCount;
    eyebrowCountEl.textContent = eyebrowCount;
    mouthCountEl.textContent = mouthCount;
});
