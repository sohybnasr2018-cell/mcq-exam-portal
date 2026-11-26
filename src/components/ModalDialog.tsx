import { useEffect, useRef, ReactNode } from 'react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  titleId: string;
  dir?: 'rtl' | 'ltr';
  lightDismiss?: boolean;
  maxWidthClass?: string;
  children: ReactNode;
}

/**
 * Accessible modal dialog built on the native HTML <dialog> element + showModal().
 * Uses `closedby="any"` when `lightDismiss` is enabled, with pointer-position fallback
 * for browsers that don't yet support `HTMLDialogElement.prototype.closedBy`.
 */
export function ModalDialog({
  open,
  onClose,
  titleId,
  dir = 'rtl',
  lightDismiss = false,
  maxWidthClass = 'max-w-3xl',
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Reset returnValue & sync React state when native close / Esc occurs
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      if (open) onClose();
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [open, onClose]);

  // Pointer-position light-dismiss fallback when `closedBy` is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !lightDismiss) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [lightDismiss]);

  if (!open) {
    return null;
  }

  const extraAttrs = lightDismiss ? ({ closedby: 'any' } as Record<string, string>) : {};

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      dir={dir}
      {...extraAttrs}
      className={`p-0 m-auto bg-transparent border-0 w-[calc(100%-1.5rem)] ${maxWidthClass} max-h-[92vh] overflow-visible focus:outline-none`}
    >
      {children}
    </dialog>
  );
}
