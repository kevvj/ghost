import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Btn, Header, s as ui } from '../components/ui';
import { downloadFromLink, findUrl, Stage } from '../links';
import { C } from '../theme';

type Props = {
  initialUrl?: string;
  onBack: () => void;
  onOpen: (kind: 'video' | 'image', uri: string) => void;
};

export default function LinkScreen({ initialUrl, onBack, onOpen }: Props) {
  const [text, setText] = useState(initialUrl ?? '');
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const start = async (raw = text) => {
    const url = findUrl(raw);
    if (!url) return setError('Pega un link de TikTok, Instagram, YouTube, X, Facebook…');
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const got = await downloadFromLink(url, setStage);
      onOpen(got.kind, got.uri);
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setStage(null);
    } finally {
      busy.current = false;
    }
  };

  useEffect(() => {
    if (initialUrl) {
      start(initialUrl);
      return;
    }
    // Si hay un link copiado, se pone solo.
    Clipboard.getStringAsync()
      .then((c) => {
        const url = findUrl(c);
        if (url) setText((t) => t || url);
      })
      .catch(() => {});
  }, []);

  const paste = async () => {
    const c = await Clipboard.getStringAsync().catch(() => '');
    const url = findUrl(c) ?? c.trim();
    setText(url);
    if (findUrl(url)) start(url);
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Desde un link" onBack={onBack} />
      <View style={st.body}>
        <Text style={st.hint}>Pega el link de un video o foto de cualquier red social. Se guarda en tu galería y se abre para editar.</Text>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="https://…"
          placeholderTextColor={C.dim}
          style={st.input}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          editable={!stage}
          onSubmitEditing={() => start()}
          returnKeyType="go"
        />
        {stage ? (
          <View style={{ gap: 10, alignItems: 'center' }}>
            <Text style={st.hint}>{stage.label}</Text>
            <View style={ui.bar}>
              <View style={[ui.barFill, { width: stage.p == null ? '35%' : `${Math.round(stage.p * 100)}%` }]} />
            </View>
          </View>
        ) : (
          <View style={st.row}>
            <Btn label="Pegar" icon="share" onPress={paste} />
            <Btn primary label="Abrir" icon="save" onPress={() => start()} />
          </View>
        )}
        {error && <Text style={st.error}>{error}</Text>}
        <Text style={st.tip}>También puedes compartir el link directo a Ghost desde la app (Compartir → Ghost).</Text>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  body: { flex: 1, padding: 20, gap: 18, justifyContent: 'center' },
  hint: { color: C.dim, textAlign: 'center' },
  input: { backgroundColor: C.panel, color: C.text, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, borderWidth: 1, borderColor: C.line },
  row: { flexDirection: 'row', gap: 10, justifyContent: 'center' },
  error: { color: '#ff6b6b', textAlign: 'center' },
  tip: { color: C.line, textAlign: 'center', fontSize: 12, marginTop: 20 },
});
