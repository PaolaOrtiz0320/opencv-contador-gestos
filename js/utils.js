// Funciones para calcular ratios y movimientos faciales

export function distance(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

// Parpadeo: ojo cerrado si la distancia vertical es pequeña
export function eyeAspectRatio(upper, lower) {
    return distance(upper, lower);
}

// Boca abierta
export function mouthAspectRatio(top, bottom) {
    return distance(top, bottom);
}

// Cejas levantadas (ya no usamos directo aquí, pero lo dejo)
export function browMovement(brow, baseline) {
    const avgY = brow.reduce((sum, pt) => sum + pt.y, 0) / brow.length;
    return baseline - avgY; // positivo si se levantan
}
