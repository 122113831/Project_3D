'use client';

import { Component, type ReactNode } from 'react';

/**
 * Penangkap galat untuk aset GLB dermaga (kapal, crane STS).
 *
 * useGLTF melempar galat bila berkas gagal dimuat (404, jaringan putus, berkas
 * rusak). Tanpa penangkap ini galat itu naik sampai kanvas dan menjatuhkan
 * SELURUH tampilan lapangan — padahal yang gagal hanya satu aset dermaga.
 * Di sini bagian itu saja yang tidak digambar.
 */
export class AssetBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn(`[dermaga] aset ${this.props.name} gagal dimuat, tidak digambar:`, error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
