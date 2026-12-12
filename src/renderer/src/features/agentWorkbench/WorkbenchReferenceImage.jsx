import { useLayoutEffect, useRef } from 'react';
import { apiUrl } from '../../api.js';

export default function WorkbenchReferenceImage({ reference, alt = '' }) {
  const image = useRef(null);
  useLayoutEffect(() => {
    if (!reference.file) return;
    const url = URL.createObjectURL(reference.file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [reference.file]);
  const source = reference.thumbnail || reference.original;
  return <img ref={image} src={source ? apiUrl(source) : undefined} alt={alt} />;
}
