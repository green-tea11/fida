import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { ArrowLeft } from 'lucide-react-native';
import { errorMessage } from '../../api/client';
import { useAuth } from '../../state/AuthProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { space } from '../../theme/tokens';
import { AppText, Button, IconButton, InlineError, TextField } from '../../components/ui';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

interface Errors {
  name?: string;
  email?: string;
  password?: string;
}

function validate(mode: 'signIn' | 'signUp', name: string, email: string, password: string): Errors {
  const errors: Errors = {};
  if (mode === 'signUp' && name.trim().length < 2) errors.name = 'Как к вам обращаться? Хотя бы две буквы.';
  if (!EMAIL.test(email.trim())) errors.email = 'Проверьте адрес почты';
  if (mode === 'signUp' && password.length < MIN_PASSWORD) errors.password = `Не короче ${MIN_PASSWORD} символов`;
  if (mode === 'signIn' && !password) errors.password = 'Введите пароль';
  return errors;
}

/** Общая форма входа и регистрации: проверка на месте, ошибка сервера под кнопкой. */
export function AuthForm({ mode }: { mode: 'signIn' | 'signUp' }) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const { signIn, signUp } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  const submit = async () => {
    const found = validate(mode, name, email, password);
    setErrors(found);
    setServerError(null);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      if (mode === 'signUp') await signUp(name, email, password);
      else await signIn(email, password);
    } catch (error) {
      setServerError(errorMessage(error));
      setBusy(false);
    }
  };

  const isSignUp = mode === 'signUp';

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.ground }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Назад" onPress={() => navigation.goBack()} />
      </View>
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.column}>
            <AppText variant="title" accessibilityRole="header">
              {isSignUp ? 'Новый аккаунт' : 'Вход'}
            </AppText>
            <AppText variant="small" tone="muted" style={styles.lead}>
              {isSignUp
                ? 'Аккаунт хранится на вашем сервере. Пароль сохраняется только в виде хеша.'
                : 'С возвращением. Чаты, документы и задачи ждут вас.'}
            </AppText>

            {isSignUp ? (
              <TextField
                label="Имя"
                value={name}
                onChangeText={setName}
                error={errors.name}
                autoComplete="name"
                textContentType="name"
                returnKeyType="next"
                onSubmitEditing={() => emailRef.current?.focus()}
                autoFocus
              />
            ) : null}
            <TextField
              ref={emailRef}
              label="Почта"
              value={email}
              onChangeText={setEmail}
              error={errors.email}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              autoFocus={!isSignUp}
            />
            <TextField
              ref={passwordRef}
              label="Пароль"
              value={password}
              onChangeText={setPassword}
              error={errors.password}
              hint={isSignUp ? `Не короче ${MIN_PASSWORD} символов` : undefined}
              secureTextEntry
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              textContentType={isSignUp ? 'newPassword' : 'password'}
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
            />
            {serverError ? <InlineError message={serverError} /> : null}
            <Button
              label={isSignUp ? 'Создать аккаунт' : 'Войти'}
              onPress={() => void submit()}
              loading={busy}
              block
              style={styles.submit}
            />
            <AppText
              variant="small"
              tone="muted"
              center
              accessibilityRole="button"
              onPress={() => navigation.navigate(isSignUp ? 'SignIn' : 'SignUp')}
            >
              {isSignUp ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
              <AppText variant="small" style={styles.link}>
                {isSignUp ? 'Войти' : 'Создать'}
              </AppText>
            </AppText>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { height: 52, justifyContent: 'center', paddingHorizontal: space.sm },
  content: { paddingHorizontal: space.xl, paddingBottom: space.xxxl, alignItems: 'center' },
  column: { width: '100%', maxWidth: 420, gap: space.lg },
  lead: { marginTop: -space.sm, marginBottom: space.sm },
  submit: { marginTop: space.sm },
  link: { textDecorationLine: 'underline' },
});
