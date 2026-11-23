import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { ErrorMessage } from '../components/shared';

export default function Login() {
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState('credentials'); // 'credentials' | 'signature'
  const [errorMessage, setErrorMessage] = useState('');
  const [nonceMessage, setNonceMessage] = useState('');

  const { login, verify } = useAuth();
  const { account, connectWallet, signMessage } = useWeb3();
  const navigate = useNavigate();

  const handleCredentialsSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setLoading(true);

    try {
      // Step 1: Connect wallet if not already connected
      let currentAccount = account;
      if (!currentAccount) {
        currentAccount = await connectWallet();
      }

      // Step 2: Request login challenge (nonce)
      const data = await login(id.trim(), password);
      setNonceMessage(data.message);
      setStep('signature');

      // Step 3: Prompt MetaMask signature
      const signature = await signMessage(data.message);

      // Step 4: Verify signature on backend
      const verifyData = await verify(id.trim(), signature);

      // Step 5: Route based on role & password change requirement
      if (verifyData.mustChangePassword) {
        navigate('/change-password');
      } else if (verifyData.role === 'admin') {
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

      if (verifyData.mustChangePassword) {
        navigate('/change-password');
      } else if (verifyData.role === 'admin') {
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

  return (
    <div className="login-container">
      <div className="login-card">
        <h1 className="login-card__title">Exam Result Registry</h1>
        <p className="login-card__subtitle">Tamper-Proof Result Management Portal</p>

        <ErrorMessage error={errorMessage} />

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
              <label htmlFor="password">Password</label>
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
        ) : (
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
              onClick={() => setStep('credentials')}
              disabled={loading}
            >
              Back to Credentials
            </button>
          </div>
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
