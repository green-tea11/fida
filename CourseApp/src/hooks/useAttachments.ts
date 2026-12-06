import { useCallback, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { errorMessage, UploadFile } from '../api/client';
import { api } from '../api/endpoints';
import type { Attachment, AttachmentKind } from '../api/types';
import { LIMITS } from '../config/app';

export interface DraftAttachment {
  localId: string;
  kind: AttachmentKind;
  name: string;
  previewUri: string | null;
  status: 'uploading' | 'ready' | 'error';
  attachment: Attachment | null;
  error: string | null;
}

const DOCUMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
];

/** blob:-ссылки (вставка картинки в браузере) живут, пока их не освободят: отпускаем, когда вложение больше не нужно. */
export function revokePreviews(items: DraftAttachment[]): void {
  for (const item of items) {
    if (item.previewUri?.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(item.previewUri);
  }
}

const nextId = () => `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** Вложения в поле ввода: выбор, загрузка на сервер, предпросмотр и удаление. */
export function useAttachments() {
  const [items, setItems] = useState<DraftAttachment[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const itemsRef = useRef<DraftAttachment[]>([]);
  itemsRef.current = items;

  const patch = useCallback((localId: string, update: Partial<DraftAttachment>) => {
    setItems((prev) => prev.map((item) => (item.localId === localId ? { ...item, ...update } : item)));
  }, []);

  const uploadOne = useCallback(
    async (file: UploadFile, kind: AttachmentKind, previewUri: string | null) => {
      const localId = nextId();
      setItems((prev) => [
        ...prev,
        { localId, kind, name: file.name, previewUri, status: 'uploading', attachment: null, error: null },
      ]);
      try {
        const attachment = kind === 'video' ? await api.files.uploadVideo(file) : await api.files.upload(file);
        patch(localId, { status: 'ready', attachment });
      } catch (error) {
        patch(localId, { status: 'error', error: errorMessage(error) });
      }
    },
    [patch],
  );

  const roomLeft = useCallback(
    (wanted: number) => {
      const free = LIMITS.maxAttachments - items.length;
      if (free <= 0) {
        setNotice(`Можно прикрепить не больше ${LIMITS.maxAttachments} файлов к одному сообщению`);
        return 0;
      }
      return Math.min(free, wanted);
    },
    [items.length],
  );

  const fromAssets = useCallback(
    async (assets: ImagePicker.ImagePickerAsset[]) => {
      const allowed = assets.slice(0, roomLeft(assets.length));
      for (const asset of allowed) {
        const isVideo = asset.type === 'video';
        if (isVideo && (asset.duration ?? 0) > LIMITS.maxVideoSeconds * 1000) {
          setNotice(`Видео длиннее ${LIMITS.maxVideoSeconds} секунд пока не поддерживается`);
          continue;
        }
        const fallbackName = isVideo ? 'video.mp4' : 'photo.jpg';
        const file: UploadFile = {
          uri: asset.uri,
          name: asset.fileName ?? fallbackName,
          mimeType: asset.mimeType ?? (isVideo ? 'video/mp4' : 'image/jpeg'),
          file: (asset as { file?: Blob }).file ?? null,
        };
        void uploadOne(file, isVideo ? 'video' : 'image', isVideo ? null : asset.uri);
      }
    },
    [roomLeft, uploadOne],
  );

  const pickMedia = useCallback(
    async (kind: 'images' | 'videos') => {
      setNotice(null);
      if (roomLeft(1) === 0) return;
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: kind === 'images' ? ['images'] : ['videos'],
        allowsMultipleSelection: kind === 'images',
        selectionLimit: kind === 'images' ? LIMITS.maxAttachments : 1,
        quality: 0.85,
        videoMaxDuration: LIMITS.maxVideoSeconds,
      });
      if (!result.canceled) await fromAssets(result.assets);
    },
    [fromAssets, roomLeft],
  );

  const takePhoto = useCallback(async () => {
    setNotice(null);
    if (roomLeft(1) === 0) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setNotice('Нет доступа к камере. Разрешите его в настройках телефона.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.85, mediaTypes: ['images', 'videos'], videoMaxDuration: LIMITS.maxVideoSeconds });
    if (!result.canceled) await fromAssets(result.assets);
  }, [fromAssets, roomLeft]);

  const pickFile = useCallback(async () => {
    setNotice(null);
    if (roomLeft(1) === 0) return;
    const result = await DocumentPicker.getDocumentAsync({
      type: [...DOCUMENT_TYPES, 'image/*'],
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (result.canceled) return;
    const allowed = result.assets.slice(0, roomLeft(result.assets.length));
    for (const asset of allowed) {
      const mime = asset.mimeType ?? 'application/octet-stream';
      const isImage = mime.startsWith('image/');
      void uploadOne(
        { uri: asset.uri, name: asset.name, mimeType: mime, file: asset.file ?? null },
        isImage ? 'image' : 'document',
        isImage ? asset.uri : null,
      );
    }
  }, [roomLeft, uploadOne]);

  /** Кадр с камеры в голосовом режиме. */
  const addCapturedImage = useCallback(
    (file: UploadFile) => uploadOne(file, 'image', file.uri),
    [uploadOne],
  );

  const remove = useCallback((localId: string) => {
    revokePreviews(itemsRef.current.filter((item) => item.localId === localId));
    setItems((prev) => prev.filter((item) => item.localId !== localId));
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    setNotice(null);
  }, []);

  const ready = items.flatMap((item) => (item.status === 'ready' && item.attachment ? [item.attachment] : []));
  const uploading = items.some((item) => item.status === 'uploading');
  /** Файл не загрузился: молча отправить без него нельзя — пусть пользователь уберёт его сам. */
  const failed = items.some((item) => item.status === 'error');

  return {
    items,
    ready,
    uploading,
    failed,
    notice,
    dismissNotice: () => setNotice(null),
    pickImages: () => pickMedia('images'),
    pickVideo: () => pickMedia('videos'),
    takePhoto,
    pickFile,
    addCapturedImage,
    remove,
    clear,
    /** Вернуть вложения в поле ввода, если сообщение не ушло (если там уже новые — не трогаем). */
    restore: (previous: DraftAttachment[]) => setItems((current) => (current.length ? current : previous)),
  };
}
