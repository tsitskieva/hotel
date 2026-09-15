"use client";

import Image from "next/image";
import { useState } from "react";
import type { ImageAsset } from "@/types";

interface Props {
  image: ImageAsset;
  /** Реальная ширина слота на разных экранах — по ней браузер выбирает файл из srcset */
  sizes: string;
  /** Только для фото первого экрана (LCP): грузится сразу и с высоким приоритетом */
  eager?: boolean;
  className?: string;
}

/**
 * Фото, заполняющее родителя, — родитель задаёт размер (aspect-ratio или высоту) и position.
 * Шаблон не знает, какие фото подставит клиент, поэтому:
 * - object-cover + focal из данных: любые пропорции заполняют слот без полей и искажений;
 * - растровые файлы идут через оптимизатор Next (srcset + WebP/AVIF по sizes), а не оригиналом;
 *   SVG-плейсхолдеры проекта оптимизатор не принимает — для них unoptimized;
 * - ниже первого экрана — lazy (поведение next/image по умолчанию);
 * - файл не загрузился — остаётся тёплая плашка того же размера, без значка битой картинки.
 */
export function CoverImage({ image, sizes, eager = false, className = "" }: Props) {
  const [failed, setFailed] = useState(false);

  return (
    <div className={`absolute inset-0 overflow-hidden bg-accent-soft ${className}`}>
      {!failed && (
        <Image
          src={image.src}
          alt={image.alt}
          fill
          sizes={sizes}
          unoptimized={image.src.endsWith(".svg")}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : undefined}
          onError={() => setFailed(true)}
          className="object-cover"
          style={image.focal ? { objectPosition: image.focal } : undefined}
        />
      )}
      {failed && (
        <span role="img" aria-label={image.alt} className="absolute inset-0" />
      )}
    </div>
  );
}
