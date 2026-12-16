import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { CropRect } from '../../modules/ghost-native/src';
import CropBox, { CROP_MARGIN, fitRect } from '../components/CropBox';
import { Icon } from '../components/Icon';
import { Btn, Chip, Chips, Header, Tabs } from '../components/ui';
import { Project, saveEdits } from '../projects';
import { ASPECTS, C } from '../theme';
import { useExporter } from '../useExporter';

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const isFull = (c: CropRect) => c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
const SIZES = [
  { label: 'Original', v: 0 },
  { label: '2160 px', v: 2160 },
  { label: '1080 px', v: 1080 },
  { label: '720 px', v: 720 },
];
const TABS = [
  { key: 'crop', label: 'Encuadre', icon: 'crop' },
  { key: 'rotate', label: 'Girar', icon: 'rotate' },
  { key: 'size', label: 'Tamaño', icon: 'hd' },
];

export default function ImageEditor({ project, onBack }: { project: Project; onBack: () => void }) {
  const file = project.file;
  const e = project.edits;
  const [img, setImg] = useState({ w: file.width || 1, h: file.height || 1 });
  const [tab, setTab] = useState('crop');
  const [aspectIdx, setAspectIdx] = useState<number>(e.aspectIdx ?? 0);
  const [crop, setCrop] = useState<CropRect>(e.crop ?? FULL);
  const [cropEditing, setCropEditing] = useState(isFull(e.crop ?? FULL));
  const [applied, setApplied] = useState(false);
  const [rotation, setRotation] = useState<number>(e.rotation ?? 0);
  const [flipH, setFlipH] = useState<boolean>(e.flipH ?? false);
  const [flipV, setFlipV] = useState<boolean>(e.flipV ?? false);
  const [size, setSize] = useState<number>(e.size ?? 0);

  useEffect(() => {
    const t = setTimeout(() => saveEdits(project.id, { aspectIdx, crop, rotation, flipH, flipV, size }), 400);
    return () => clearTimeout(t);
  }, [aspectIdx, crop, rotation, flipH, flipV, size]);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const exporter = useExporter();

  useEffect(() => {
    Image.getSize(file.uri, (w, h) => setImg({ w, h }), () => {});
  }, [file.uri]);

  const r90 = rotation % 180 !== 0;
  const chooseAspect = (i: number, rot = rotation) => {
    setAspectIdx(i);
    setCropEditing(true);
    const a = ASPECTS[i].value;
    setCrop(fitRect(a ? (rot % 180 ? 1 / a : a) : null, img.w, img.h));
  };

  const view = useMemo(() => {
    if (!box.w) return null;
    const editing = tab === 'crop' && cropEditing;
    const c = editing ? FULL : crop;
    const cw = img.w * c.w;
    const ch = img.h * c.h;
    const rot = editing ? 0 : rotation;
    const ow = rot % 180 ? ch : cw;
    const oh = rot % 180 ? cw : ch;
    const m = editing ? CROP_MARGIN * 2 : 0;
    const k = Math.min((box.w - m) / ow, (box.h - m) / oh);
    return { k, c, cw, ch, ow, oh, rot, editing };
  }, [box, tab, crop, img, rotation, cropEditing]);

  const changeTab = (k: string) => {
    if (k === 'crop') setCropEditing(isFull(crop));
    setTab(k);
  };
  const confirmCrop = () => {
    setCropEditing(false);
    setApplied(true);
    setTimeout(() => setApplied(false), 1600);
  };

  const save = () =>
    exporter.runTask(async () => {
      const ctx = ImageManipulator.manipulate(file.uri);
      const full = crop.x < 0.001 && crop.y < 0.001 && crop.w > 0.999 && crop.h > 0.999;
      if (!full) {
        ctx.crop({
          originX: Math.round(crop.x * img.w),
          originY: Math.round(crop.y * img.h),
          width: Math.round(crop.w * img.w),
          height: Math.round(crop.h * img.h),
        });
      }
      if (rotation) ctx.rotate(rotation);
      if (flipH) ctx.flip('horizontal');
      if (flipV) ctx.flip('vertical');
      if (size) {
        let w = crop.w * img.w;
        let h = crop.h * img.h;
        if (r90) [w, h] = [h, w];
        if (Math.max(w, h) > size) ctx.resize(w >= h ? { width: size } : { height: size });
      }
      const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
      return out.uri;
    });

  return (
    <View style={{ flex: 1 }}>
      <Header title="Foto" onBack={onBack} right={<Btn primary label="Guardar" onPress={save} />} />
      <View style={st.stage} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 24 })}>
        {view && (
          <View style={{ width: view.ow * view.k, height: view.oh * view.k, alignItems: 'center', justifyContent: 'center' }}>
            <View
              style={{
                width: view.cw * view.k,
                height: view.ch * view.k,
                overflow: view.editing ? 'visible' : 'hidden',
                transform: [{ rotate: `${view.rot}deg` }, { scaleX: flipH && !view.editing ? -1 : 1 }, { scaleY: flipV && !view.editing ? -1 : 1 }],
              }}
            >
              <Image
                source={{ uri: file.uri }}
                style={{ position: 'absolute', left: -view.c.x * img.w * view.k, top: -view.c.y * img.h * view.k, width: img.w * view.k, height: img.h * view.k }}
              />
              {view.editing && (
                <CropBox
                  width={img.w * view.k}
                  height={img.h * view.k}
                  rect={crop}
                  aspect={ASPECTS[aspectIdx].value ? (r90 ? 1 / ASPECTS[aspectIdx].value! : ASPECTS[aspectIdx].value) : null}
                  onChange={setCrop}
                />
              )}
            </View>
          </View>
        )}
        {applied && (
          <View style={st.applied} pointerEvents="none">
            <Icon name="check" size={18} color={C.onAccent} />
            <Text style={st.appliedText}>Recorte aplicado</Text>
          </View>
        )}
      </View>

      <View style={st.panel}>
        {tab === 'crop' &&
          (cropEditing ? (
            <View style={{ gap: 12 }}>
              <Chips>
                {ASPECTS.map((a, i) => (
                  <Chip key={a.label} label={a.label} active={i === aspectIdx} onPress={() => chooseAspect(i)} />
                ))}
                <Chip label="Restablecer" onPress={() => { setAspectIdx(0); setCrop(FULL); }} />
              </Chips>
              <View style={st.row}>
                <Btn primary label="Confirmar" icon="check" onPress={confirmCrop} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12, alignItems: 'center' }}>
              <Text style={{ color: C.dim }}>{isFull(crop) ? 'Sin recorte' : `Recorte aplicado · ${ASPECTS[aspectIdx].label}`}</Text>
              <View style={st.row}>
                <Btn primary label="Editar recorte" icon="crop" onPress={() => setCropEditing(true)} />
                {!isFull(crop) && <Btn label="Quitar" icon="close" onPress={() => { setAspectIdx(0); setCrop(FULL); setCropEditing(true); }} />}
              </View>
            </View>
          ))}
        {tab === 'rotate' && (
          <View style={st.row}>
            <Btn
              label="Girar 90°"
              icon="rotate"
              onPress={() => {
                const next = (rotation + 90) % 360;
                setRotation(next);
                if (ASPECTS[aspectIdx].value) chooseAspect(aspectIdx, next);
              }}
            />
            <Btn label="Espejo" icon="flipH" onPress={() => setFlipH(!flipH)} />
            <Btn label="Voltear" icon="flipV" onPress={() => setFlipV(!flipV)} />
          </View>
        )}
        {tab === 'size' && (
          <Chips>
            {SIZES.map((x) => (
              <Chip key={x.v} label={x.label} active={x.v === size} onPress={() => setSize(x.v)} />
            ))}
          </Chips>
        )}
      </View>
      <Tabs tabs={TABS} value={tab} onChange={changeTab} />
      {exporter.ui}
    </View>
  );
}

const st = StyleSheet.create({
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
  applied: { position: 'absolute', top: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  appliedText: { color: C.onAccent, fontWeight: '700' },
  panel: { minHeight: 110, justifyContent: 'center', paddingVertical: 14, backgroundColor: C.bg },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap', paddingHorizontal: 16 },
});
