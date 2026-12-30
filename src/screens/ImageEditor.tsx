import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CropRect, Ghost } from '../../modules/ghost-native/src';
import CropBox, { CROP_MARGIN, fitRect } from '../components/CropBox';
import { Checker, Placer } from '../components/Frame';
import DrawPad from '../components/DrawPad';
import DrawPanel from '../components/DrawPanel';
import { Icon } from '../components/Icon';
import LayerCanvas from '../components/LayerCanvas';
import LayerPanel from '../components/LayerPanel';
import { Btn, Chip, Chips, Header, Tabs } from '../components/ui';
import { Brush, DEFAULT_BRUSH } from '../draw';
import { useHistorial } from '../historial';
import { ANIM_LOOP_S, fitPlace, FULL_PLACE, imageLayer, Layer, layersForExport, Place } from '../layers';
import { normalizeImage, outPath, pickImage } from '../media';
import { addAsset, Project, saveEdits } from '../projects';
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
const ZOOMS = [1, 0.85, 0.7, 0.5];
const BGS = [
  { label: 'Transparente', v: '' },
  { label: 'Negro', v: '#000000' },
  { label: 'Blanco', v: '#FFFFFF' },
];
const TABS = [
  { key: 'crop', label: 'Encuadre', icon: 'crop' },
  { key: 'add', label: 'Añadir', icon: 'text' },
  { key: 'draw', label: 'Dibujar', icon: 'brush' },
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
  // Lienzo ampliado: la foto entera dentro de una proporción, con espacio alrededor.
  const [canvas, setCanvas] = useState<boolean>(e.canvas ?? false);
  const [place, setPlace] = useState<Place | null>(e.place ?? null);
  const [bg, setBg] = useState<string>(e.bg ?? '');
  const [layers, setLayers] = useState<Layer[]>(e.layers ?? []);
  const [selected, setSelected] = useState<string | null>(null);
  const [brush, setBrush] = useState<Brush>(DEFAULT_BRUSH);
  // Deshacer y rehacer lo que va encima de la foto (botones en Dibujar).
  const history = useHistorial(project.id, layers, setLayers, true);
  const [cropEditing, setCropEditing] = useState(isFull(e.crop ?? FULL) && !e.canvas);
  const [applied, setApplied] = useState(false);
  const [rotation, setRotation] = useState<number>(e.rotation ?? 0);
  const [flipH, setFlipH] = useState<boolean>(e.flipH ?? false);
  const [flipV, setFlipV] = useState<boolean>(e.flipV ?? false);
  const [size, setSize] = useState<number>(e.size ?? 0);

  useEffect(() => {
    const t = setTimeout(() => saveEdits(project.id, { aspectIdx, crop, canvas, place, bg, layers, rotation, flipH, flipV, size }), 400);
    return () => clearTimeout(t);
  }, [aspectIdx, crop, canvas, place, bg, layers, rotation, flipH, flipV, size]);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const exporter = useExporter();
  // Con figuras en movimiento, al guardar se pregunta: video, GIF o imagen.
  const [asking, setAsking] = useState(false);
  const moving = layers.some((l) => l.anim);
  const t0 = useRef(Date.now());
  const animClock = () => ((Date.now() - t0.current) / 1000) % ANIM_LOOP_S;

  useEffect(() => {
    Image.getSize(file.uri, (w, h) => setImg({ w, h }), () => {});
  }, [file.uri]);

  const r90 = rotation % 180 !== 0;
  const aspect = ASPECTS[aspectIdx].value;
  const chooseAspect = (i: number, rot = rotation, withCanvas = canvas) => {
    setAspectIdx(i);
    setCropEditing(true);
    setPlace(null);
    const a = ASPECTS[i].value;
    setCrop(withCanvas ? FULL : fitRect(a ? (rot % 180 ? 1 / a : a) : null, img.w, img.h));
  };

  // Geometría: contenido (recortado y girado) -> lienzo -> pantalla.
  const editingCrop = tab === 'crop' && cropEditing && !canvas;
  const canvasEditing = tab === 'crop' && cropEditing && canvas;
  const c = editingCrop || canvas ? FULL : crop;
  const cw = img.w * c.w;
  const ch = img.h * c.h;
  const rot = editingCrop ? 0 : rotation;
  const ow = rot % 180 ? ch : cw;
  const oh = rot % 180 ? cw : ch;
  let fw = ow;
  let fh = oh;
  if (canvas && aspect && !editingCrop) {
    if (ow / oh > aspect) fh = ow / aspect;
    else fw = oh * aspect;
  }
  const fit = fitPlace(ow / oh, fw / fh);
  const eff = canvas && !editingCrop ? place ?? fit : FULL_PLACE;
  const zoom = eff.w / fit.w;
  const m = editingCrop ? CROP_MARGIN * 2 : 0;
  const k = box.w ? Math.min((box.w - m) / fw, (box.h - m) / fh) : 0;
  const fwd = fw * k;
  const fhd = fh * k;
  const k2 = (eff.w * fwd) / ow; // escala del contenido en pantalla

  const addImage = async () => {
    const f = await pickImage();
    if (!f) return;
    try {
      const im = await normalizeImage(f.uri);
      const l = imageLayer(await addAsset(project.id, im.uri), im.w, im.h, (1000 * fh) / fw);
      setLayers((ls) => [...ls, l]);
      setSelected(l.id);
    } catch (err: any) {
      Alert.alert('No se pudo añadir', String(err?.message ?? err));
    }
  };

  const changeTab = (t: string) => {
    if (t === 'crop') setCropEditing(isFull(crop) && !canvas);
    if (t !== 'add') setSelected(null);
    setTab(t);
  };
  const confirmCrop = () => {
    setCropEditing(false);
    setApplied(true);
    setTimeout(() => setApplied(false), 1600);
  };

  // Foto armada (recorte, giro, lienzo) sin capas: la base del video o el GIF.
  const composeBase = async () => {
    if (!Ghost) throw new Error('Módulo nativo no disponible');
    const ctx = ImageManipulator.manipulate(file.uri);
    if (!canvas && !isFull(crop)) {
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
    const base = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.PNG });
    let W = base.width / eff.w;
    let H = base.height / eff.h;
    const sc = Math.min(1, (size || 1920) / Math.max(W, H));
    W *= sc;
    H *= sc;
    return Ghost.composeImage({
      uri: base.uri,
      output: outPath('png'),
      width: Math.max(2, Math.round(W / 2) * 2),
      height: Math.max(2, Math.round(H / 2) * 2),
      place: canvas ? eff : null,
      bg: canvas ? bg : '',
      layers: [],
      png: true,
    });
  };

  const saveMoving = (kind: 'video' | 'gif') => {
    setAsking(false);
    exporter.runNative(async () => {
      const base = await composeBase();
      if (kind === 'gif') {
        return Ghost!.makeGif({ uri: base, output: outPath('gif'), layers: layersForExport(layers), maxSide: Math.min(size || 480, 480), durationMs: ANIM_LOOP_S * 1000, fps: 15 });
      }
      return Ghost!.exportMedia({ uri: base, output: outPath('mp4'), imageDurationMs: ANIM_LOOP_S * 2000, layers: layersForExport(layers), maxShortSide: 1080 });
    });
  };

  const save = () => (moving ? setAsking(true) : saveImage());

  const saveImage = () =>
    exporter.runTask(async () => {
      setAsking(false);
      const ctx = ImageManipulator.manipulate(file.uri);
      if (!canvas && !isFull(crop)) {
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

      if (!canvas && !layers.length) {
        if (size) {
          let w = c.w * img.w;
          let h = c.h * img.h;
          if (r90) [w, h] = [h, w];
          if (Math.max(w, h) > size) ctx.resize(w >= h ? { width: size } : { height: size });
        }
        return (await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.92 })).uri;
      }

      // Con lienzo o capas: se arma la foto final en nativo (fondo + foto + capas).
      if (!Ghost) throw new Error('Módulo nativo no disponible');
      const base = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.PNG });
      let W = base.width / eff.w;
      let H = base.height / eff.h;
      const sc = Math.min(1, (size || 4096) / Math.max(W, H));
      W *= sc;
      H *= sc;
      const png = canvas && bg === '';
      return Ghost.composeImage({
        uri: base.uri,
        output: outPath(png ? 'png' : 'jpg'),
        width: Math.round(W),
        height: Math.round(H),
        place: canvas ? eff : null,
        bg: canvas ? bg : '',
        layers: layersForExport(layers),
        png,
      });
    });

  return (
    <View style={{ flex: 1 }} {...history.touch}>
      <Header title="Foto" onBack={onBack} right={<Btn primary label="Guardar" onPress={save} />} />
      <Pressable style={st.stage} onPress={() => setSelected(null)} onLayout={(ev) => setBox({ w: ev.nativeEvent.layout.width - 24, h: ev.nativeEvent.layout.height - 24 })}>
        {k > 0 && (
          <View style={{ width: fwd, height: fhd, overflow: editingCrop ? 'visible' : 'hidden', backgroundColor: canvas && bg ? bg : 'transparent' }}>
            {canvas && !bg && <Checker width={fwd} height={fhd} />}
            <Placer place={eff} width={fwd} height={fhd} enabled={canvasEditing} onChange={setPlace}>
              <View
                style={{
                  width: cw * k2,
                  height: ch * k2,
                  overflow: editingCrop ? 'visible' : 'hidden',
                  transform: [{ rotate: `${rot}deg` }, { scaleX: flipH && !editingCrop ? -1 : 1 }, { scaleY: flipV && !editingCrop ? -1 : 1 }],
                }}
              >
                <Image
                  source={{ uri: file.uri }}
                  style={{ position: 'absolute', left: -c.x * img.w * k2, top: -c.y * img.h * k2, width: img.w * k2, height: img.h * k2 }}
                />
                {editingCrop && (
                  <CropBox
                    width={img.w * k2}
                    height={img.h * k2}
                    rect={crop}
                    aspect={aspect ? (r90 ? 1 / aspect : aspect) : null}
                    onChange={setCrop}
                  />
                )}
              </View>
            </Placer>
            {!editingCrop && (
              <LayerCanvas
                layers={layers}
                width={fwd}
                height={fhd}
                interactive={tab === 'add'}
                clock={animClock}
                selected={selected}
                onSelect={setSelected}
                onChange={(l) => setLayers((ls) => ls.map((x) => (x.id === l.id ? l : x)))}
                onDelete={(id) => { setLayers((ls) => ls.filter((x) => x.id !== id)); setSelected(null); }}
              />
            )}
            {tab === 'draw' && <DrawPad width={fwd} height={fhd} brush={brush} layers={layers} onLayers={setLayers} />}
          </View>
        )}
        {applied && (
          <View style={st.applied} pointerEvents="none">
            <Icon name="check" size={18} color={C.onAccent} />
            <Text style={st.appliedText}>Encuadre aplicado</Text>
          </View>
        )}
      </Pressable>

      <View style={st.panel}>
        {tab === 'crop' &&
          (cropEditing ? (
            <View style={{ gap: 10 }}>
              <Chips>
                {ASPECTS.map((a, i) => (
                  <Chip key={a.label} label={a.label} active={i === aspectIdx} onPress={() => chooseAspect(i)} />
                ))}
              </Chips>
              <Chips>
                <Chip label="Recortar" active={!canvas} onPress={() => { setCanvas(false); chooseAspect(aspectIdx, rotation, false); }} />
                <Chip label="Ampliar lienzo" active={canvas} onPress={() => { setCanvas(true); chooseAspect(aspectIdx, rotation, true); }} />
                <Chip label="Restablecer" onPress={() => { setCanvas(false); setAspectIdx(0); setCrop(FULL); setPlace(null); }} />
              </Chips>
              {canvas && (
                <>
                  <Chips>
                    {ZOOMS.map((z) => (
                      <Chip key={z} label={`${z * 100}%`} active={Math.abs(zoom - z) < 0.01} onPress={() => setPlace(fitPlace(ow / oh, fw / fh, z, { x: eff.x + eff.w / 2, y: eff.y + eff.h / 2 }))} />
                    ))}
                    <Chip label="Centrar" onPress={() => setPlace(fitPlace(ow / oh, fw / fh, zoom))} />
                  </Chips>
                  <Chips>
                    {BGS.map((b) => (
                      <Chip key={b.label} label={b.label} active={b.v === bg} onPress={() => setBg(b.v)} />
                    ))}
                  </Chips>
                </>
              )}
              <View style={st.row}>
                {canvas && <Text style={{ color: C.dim, alignSelf: 'center' }}>Arrastra la foto para moverla</Text>}
                <Btn primary label="Confirmar" icon="check" onPress={confirmCrop} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12, alignItems: 'center' }}>
              <Text style={{ color: C.dim }}>
                {isFull(crop) && !canvas ? 'Sin recorte' : `${canvas ? 'Lienzo' : 'Recorte'} · ${ASPECTS[aspectIdx].label}`}
              </Text>
              <View style={st.row}>
                <Btn primary label="Editar encuadre" icon="crop" onPress={() => setCropEditing(true)} />
                {(!isFull(crop) || canvas) && (
                  <Btn label="Quitar" icon="close" onPress={() => { setCanvas(false); setAspectIdx(0); setCrop(FULL); setPlace(null); setCropEditing(true); }} />
                )}
              </View>
            </View>
          ))}
        {tab === 'add' && <LayerPanel layers={layers} selected={selected} frameH={(1000 * fh) / fw} onLayers={setLayers} onSelect={setSelected} animations onImage={addImage} />}
        {tab === 'draw' && <DrawPanel brush={brush} onBrush={setBrush} layers={layers} onLayers={setLayers} history={history} />}
        {tab === 'rotate' && (
          <View style={st.row}>
            <Btn
              label="Girar 90°"
              icon="rotate"
              onPress={() => {
                const next = (rotation + 90) % 360;
                setRotation(next);
                setPlace(null);
                if (ASPECTS[aspectIdx].value && !canvas) chooseAspect(aspectIdx, next);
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
      <Modal visible={asking} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setAsking(false)}>
        <Pressable style={st.askBg} onPress={() => setAsking(false)}>
          <Pressable style={st.askBox} onPress={() => {}}>
            <Text style={st.askTitle}>Tiene movimiento. ¿Cómo lo guardas?</Text>
            <AskOption icon="video" label="Video" hint={`MP4 de ${ANIM_LOOP_S * 2} s`} onPress={() => saveMoving('video')} />
            <AskOption icon="play" label="GIF" hint="Animado, en bucle" onPress={() => saveMoving('gif')} />
            <AskOption icon="image" label="Imagen" hint="Foto quieta" onPress={saveImage} />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function AskOption({ icon, label, hint, onPress }: { icon: any; label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.askOpt, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={22} color={C.text} />
      <View>
        <Text style={st.askLabel}>{label}</Text>
        <Text style={st.askHint}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  askBg: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
  askBox: { width: '82%', backgroundColor: C.panel, borderRadius: 20, padding: 18, gap: 10 },
  askTitle: { color: C.text, fontSize: 16, fontWeight: '700', marginBottom: 4 },
  askOpt: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.bg, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 },
  askLabel: { color: C.text, fontSize: 15, fontWeight: '600' },
  askHint: { color: C.dim, fontSize: 12 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
  applied: { position: 'absolute', top: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  appliedText: { color: C.onAccent, fontWeight: '700' },
  panel: { minHeight: 120, justifyContent: 'center', paddingVertical: 12, backgroundColor: C.bg },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap', paddingHorizontal: 16 },
});
