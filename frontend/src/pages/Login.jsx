import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { ErrorMessage, SuccessMessage } from '../components/shared';

export default function Login() {
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState('credentials'); // 'credentials' | 'signature' | 'forgot'
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [nonceMessage, setNonceMessage] = useState('');

  // Forgot password state
  const [forgotId, setForgotId] = useState('');

  const { login, verify } = useAuth();
  const { account, connectWallet, signMessage } = useWeb3();
  const navigate = useNavigate();

  const handleCredentialsSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    setLoading(true);

    try {
      // Step 1: Connect wallet if not already connected
      let currentAccount = account;
      if (!currentAccount) {
        currentAccount = await connectWallet();
      }

      // Step 2: Request login challenge (nonce)
      const data = await login(id.trim(), password);
      setNonceMessage(data.message || data.nonce);
      setStep('signature');

      // Step 3: Prompt MetaMask signature
      const signature = await signMessage(data.message || data.nonce);

      // Step 4: Verify signature on backend
      const verifyData = await verify(id.trim(), signature);

      // Step 5: Route based on role
      if (verifyData.role === 'admin') {
        navigate('/admin');
      } else if (verifyData.role === 'faculty') {
        navigate('/faculty');
      } else if (verifyData.role === 'student') {
        navigate('/student');
      } else {
        navigate('/');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Login failed. Please check credentials and connected wallet.');
      setStep('credentials');
    } finally {
      setLoading(false);
    }
  };

  const handleRetrySignature = async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const signature = await signMessage(nonceMessage);
      const verifyData = await verify(id.trim(), signature);

      if (verifyData.role === 'admin') {
        navigate('/admin');
      } else if (verifyData.role === 'faculty') {
        navigate('/faculty');
      } else if (verifyData.role === 'student') {
        navigate('/student');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Signature verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: forgotId.trim() }),
      });
      const data = await res.json();
      setSuccessMessage(data.message || 'If an account exists with this ID, an activation link has been sent.');
      setForgotId('');
    } catch {
      setSuccessMessage('If an account exists with this ID, an activation link has been sent.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <h1 className="login-card__title">Exam Result Registry</h1>
        <p className="login-card__subtitle">Tamper-Proof Result Management Portal</p>

        <ErrorMessage error={errorMessage} />
        <SuccessMessage message={successMessage} />

        {step === 'credentials' ? (
          <form onSubmit={handleCredentialsSubmit}>
            <div className="form-group">
              <label htmlFor="userId">User ID / Roll Number</label>
              <input
                id="userId"
                type="text"
                className="form-input"
                placeholder="Enter ID (e.g. ADMIN001, FAC001, COMP2024001)"
                value={id}
                onChange={(e) => setId(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="password">Password</label>
                <button
                  type="button"
                  style={{ background: 'none', border: 'none', color: 'var(--color-accent)', fontSize: '0.8rem', cursor: 'pointer', padding: 0 }}
                  onClick={() => { setStep('forgot'); setErrorMessage(''); setSuccessMessage(''); }}
                >
                  Forgot password?
                </button>
              </div>
              <input
                id="password"
                type="password"
                className="form-input"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <button
              type="submit"
              className="btn btn--primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: '1rem' }}
              disabled={loading}
            >
              {loading ? (
                <>
                  <span className="spinner"></span> Connecting & Authenticating...
                </>
              ) : (
                'Sign In with MetaMask'
              )}
            </button>
          </form>
        ) : step === 'signature' ? (
          <div>
            <div className="alert alert--info">
              Credentials accepted. Please sign the authentication challenge in your connected MetaMask wallet.
            </div>
            <button
              className="btn btn--primary"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={handleRetrySignature}
              disabled={loading}
            >
              {loading ? <span className="spinner"></span> : 'Sign Challenge in MetaMask'}
            </button>
            <button
              className="btn btn--secondary"
              style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
              onClick={() => { setStep('credentials'); setErrorMessage(''); }}
              disabled={loading}
            >
              Back to Credentials
            </button>
          </div>
        ) : (
          <form onSubmit={handleForgotPasswordSubmit}>
            <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '1rem' }}>
              Enter your login ID or roll number to request a new activation link sent to your registered email address.
            </p>
            <div className="form-group">
              <label htmlFor="forgotId">User ID / Roll Number</label>
              <input
                id="forgotId"
                type="text"
                className="form-input"
                placeholder="Enter ID or roll number"
                value={forgotId}
                onChange={(e) => setForgotId(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <button
              type="submit"
              className="btn btn--primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
              disabled={loading}
            >
              {loading ? <span className="spinner"></span> : 'Send Activation Link'}
            </button>

            <button
              type="button"
              className="btn btn--secondary"
              style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
              onClick={() => { setStep('credentials'); setErrorMessage(''); setSuccessMessage(''); }}
              disabled={loading}
            >
              Back to Login
            </button>
          </form>
        )}

        <div style={{ marginTop: '1.5rem', textAlign: 'center', fontSize: '0.85rem' }}>
          <Link to="/verify" style={{ color: 'var(--color-accent)' }}>
            Public Result Verification Portal
          </Link>
        </div>
      </div>
    </div>
  );
}
