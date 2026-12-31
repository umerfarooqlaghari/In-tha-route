import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthLayout, FormError } from '@/components/auth/AuthLayout';
import { SignupScreen } from '@/components/auth/SignupScreen';
import { SignupRole, WelcomeScreen } from '@/components/auth/WelcomeScreen';
import { Button, Field } from '@/components/ui';
import { Brand } from '@/constants/brand';
import { useInThaRoute } from '@/context/InThaRouteContext';
import { ApiError, forgotPasswordRequest, loginRequest, resetPasswordRequest } from '@/services/authApi';

type Step =
  | { name: 'welcome' }
  | { name: 'login' }
  | { name: 'forgot'; email: string }
  | { name: 'signup'; role: SignupRole };

/** Signed-out flow: welcome → sign up (restaurant or driver) or log in (every role). */
export function LoginScreen() {
  const [step, setStep] = useState<Step>({ name: 'welcome' });
  const toWelcome = () => setStep({ name: 'welcome' });
  const toLogin = () => setStep({ name: 'login' });

  if (step.name === 'signup') {
    return <SignupScreen key={step.role} role={step.role} onBack={toWelcome} onLogin={toLogin} />;
  }
  if (step.name === 'forgot') return <ForgotPasswordForm initialEmail={step.email} onBack={toLogin} />;
  if (step.name === 'login') return <LoginForm onBack={toWelcome} onForgot={(email) => setStep({ name: 'forgot', email })} />;
  return <WelcomeScreen onSignup={(role) => setStep({ name: 'signup', role })} onLogin={toLogin} />;
}

/** One sign-in form for restaurants, drivers and admins; the server decides the role. */
function LoginForm({ onBack, onForgot }: { onBack: () => void; onForgot: (email: string) => void }) {
  const { signIn } = useInThaRoute();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    const local: Record<string, string> = {};
    if (!email.trim()) local.email = 'Email is required.';
    if (!password) local.password = 'Password is required.';
    setErrors(local);
    setFormError(null);
    if (Object.keys(local).length) return;

    setLoading(true);
    try {
      signIn(await loginRequest(email.trim().toLowerCase(), password));
    } catch (err) {
      setLoading(false);
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      else setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <AuthLayout title="Log in" subtitle="Use the email and password for your account." onBack={onBack}>
      <View style={styles.form}>
        <Field
          label="Email"
          testID="login-email"
          value={email}
          onChangeText={setEmail}
          error={errors.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
        <Field
          label="Password"
          testID="login-password"
          value={password}
          onChangeText={setPassword}
          error={errors.password}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
          returnKeyType="go"
        />
        <Pressable
          testID="login-forgot"
          onPress={() => onForgot(email.trim().toLowerCase())}
          hitSlop={10}
          style={styles.forgot}
          accessibilityRole="button">
          <Text style={styles.forgotText}>Forgot password?</Text>
        </Pressable>
        <FormError message={formError} />
        <Button label="Log in" onPress={submit} loading={loading} style={styles.cta} />
      </View>
    </AuthLayout>
  );
}

/**
 * Forgot password: the email gets a 6-digit code; the code and a new password set it, and
 * the user is signed in with the new password (every other device is signed out).
 */
function ForgotPasswordForm({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const { signIn } = useInThaRoute();
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fail = (err: unknown) => {
    setLoading(false);
    if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
    else setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
  };

  const sendCode = async () => {
    const address = email.trim().toLowerCase();
    setErrors(address ? {} : { email: 'Email is required.' });
    setFormError(null);
    if (!address) return;
    setLoading(true);
    try {
      await forgotPasswordRequest(address);
      setLoading(false);
      setEmail(address);
      setNotice(`If ${address} has an account, we have emailed it a 6-digit code. Check your spam folder too.`);
      setStage('code');
    } catch (err) {
      fail(err);
    }
  };

  const reset = async () => {
    const local: Record<string, string> = {};
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) local.code = 'Enter the 6-digit code from the email.';
    if (!password) local.newPassword = 'Choose a new password.';
    setErrors(local);
    setFormError(null);
    if (Object.keys(local).length) return;
    setLoading(true);
    try {
      await resetPasswordRequest(email, code.replace(/\s/g, ''), password);
      signIn(await loginRequest(email, password));
    } catch (err) {
      fail(err);
    }
  };

  if (stage === 'email') {
    return (
      <AuthLayout
        title="Forgot password"
        subtitle="Enter the email you sign in with. We will send you a code to set a new password."
        onBack={onBack}>
        <View style={styles.form}>
          <Field
            label="Email"
            testID="forgot-email"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            onSubmitEditing={sendCode}
            returnKeyType="send"
          />
          <FormError message={formError} />
          <Button label="Send code" testID="forgot-send" onPress={sendCode} loading={loading} style={styles.cta} />
        </View>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Set a new password" subtitle={notice ?? undefined} onBack={() => setStage('email')}>
      <View style={styles.form}>
        <Field
          label="6-digit code"
          testID="forgot-code"
          value={code}
          onChangeText={setCode}
          error={errors.code}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={7}
        />
        <Field
          label="New password"
          testID="forgot-password"
          value={password}
          onChangeText={setPassword}
          error={errors.newPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          onSubmitEditing={reset}
          returnKeyType="go"
        />
        <Text style={styles.hint}>At least 8 characters, with a capital letter and a number.</Text>
        <FormError message={formError} />
        <Button label="Save and log in" testID="forgot-save" onPress={reset} loading={loading} style={styles.cta} />
        <Button label="Send a new code" variant="ghost" onPress={sendCode} disabled={loading} />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  cta: { marginTop: 8 },
  forgot: { alignSelf: 'flex-end', marginTop: -6 },
  forgotText: { color: Brand.colors.primary, fontWeight: '700', fontSize: 14 },
  hint: { color: Brand.colors.ink2, fontSize: 13, marginTop: -8 },
});
