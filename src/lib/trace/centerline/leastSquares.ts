// Sparse least squares for the stroke solve (solve.ts): rows of a few terms, some hundred unknowns.

/** Up to this many unknowns the normal equations are solved directly. */
const DENSE_MOST = 500

/** A sparse least-squares system over the points of the strokes. */
export class System {
  private idx: number[] = []
  private val: number[] = []
  private ptr: number[] = [0]
  private rhs: number[] = []
  /** One equation: Σ val·Δ[idx] = rhs, already weighted. */
  add(terms: [number, number][], rhs: number): void {
    for (const [i, v] of terms)
      if (i >= 0 && v !== 0) {
        this.idx.push(i)
        this.val.push(v)
      }
    this.ptr.push(this.idx.length)
    this.rhs.push(rhs)
  }
  /** The least-squares answer, `damp` added to the diagonal of the normal equations. */
  solve(n: number, damp: number): Float64Array {
    return (n <= DENSE_MOST ? this.cholesky(n, damp) : null) ?? this.gradients(n, damp, 600)
  }
  private cholesky(n: number, damp: number): Float64Array | null {
    const { idx, val, ptr, rhs } = this
    const A = new Float64Array(n * n)
    const x = new Float64Array(n)
    for (let r = 0; r < rhs.length; r++)
      for (let j = ptr[r]; j < ptr[r + 1]; j++) {
        x[idx[j]] += val[j] * rhs[r]
        for (let k = ptr[r]; k < ptr[r + 1]; k++) if (idx[k] <= idx[j]) A[idx[j] * n + idx[k]] += val[j] * val[k]
      }
    for (let i = 0; i < n; i++) {
      A[i * n + i] += damp
      for (let j = 0; j <= i; j++) {
        let v = A[i * n + j]
        for (let k = 0; k < j; k++) v -= A[i * n + k] * A[j * n + k]
        if (i === j) {
          if (!(v > 0)) return null
          A[i * n + i] = Math.sqrt(v)
        } else A[i * n + j] = v / A[j * n + j]
      }
    }
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < i; k++) x[i] -= A[i * n + k] * x[k]
      x[i] /= A[i * n + i]
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let k = i + 1; k < n; k++) x[i] -= A[k * n + i] * x[k]
      x[i] /= A[i * n + i]
    }
    return x
  }
  /** The same by conjugate gradients, for more unknowns than a dense matrix is good for. */
  private gradients(n: number, damp: number, iterations: number): Float64Array {
    const { idx, val, ptr, rhs } = this
    const m = rhs.length
    const diag = new Float64Array(n).fill(damp)
    const g = new Float64Array(n)
    for (let r = 0; r < m; r++)
      for (let k = ptr[r]; k < ptr[r + 1]; k++) {
        diag[idx[k]] += val[k] * val[k]
        g[idx[k]] += val[k] * rhs[r]
      }
    const x = new Float64Array(n)
    const res = g.slice()
    const z = new Float64Array(n)
    const Ap = new Float64Array(n)
    let rz = 0
    for (let i = 0; i < n; i++) {
      z[i] = res[i] / diag[i]
      rz += res[i] * z[i]
    }
    const p = z.slice()
    const stop = 1e-8 * rz
    for (let it = 0; it < iterations && rz > stop && rz > 1e-14; it++) {
      for (let i = 0; i < n; i++) Ap[i] = damp * p[i]
      for (let r = 0; r < m; r++) {
        let s = 0
        for (let k = ptr[r]; k < ptr[r + 1]; k++) s += val[k] * p[idx[k]]
        for (let k = ptr[r]; k < ptr[r + 1]; k++) Ap[idx[k]] += val[k] * s
      }
      let pAp = 0
      for (let i = 0; i < n; i++) pAp += p[i] * Ap[i]
      if (!(pAp > 0)) break
      const alpha = rz / pAp
      let next = 0
      for (let i = 0; i < n; i++) {
        x[i] += alpha * p[i]
        res[i] -= alpha * Ap[i]
        z[i] = res[i] / diag[i]
        next += res[i] * z[i]
      }
      const beta = next / rz
      rz = next
      for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i]
    }
    return x
  }
}
