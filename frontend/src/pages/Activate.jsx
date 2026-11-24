import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useWeb3 } from '../context/Web3Context';
import { ErrorMessage, SuccessMessage, Loading } from '../components/shared';

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 6) + '...' + addr.slice(-4);
}

export default function Activate() {
  const [token, setToken] = useState('');
  const [userInfo, setUserInfo] = useState(null);
  const [nonceMessage, setNonceMessage] = useState('');
  const [signature, setSignature] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const { account, connectWallet, signMessage } = useWeb3();
  const navigate = useNavigate();

  useEffect(() => {
    // 1. Read token from URL fragment (#token=...)
    const hash = window.location.hash;
    const match = hash.match(/token=([a-zA-Z0-9_-]+)/);
    const extractedToken = match ? match[1] : '';

    // Immediately remove token from the address bar to prevent leaking in history/logs
    history.replaceState(null, '', window.location.pathname);

    if (!extractedToken) {
      setError('Activation link is invalid or expired.');
      setLoading(false);
      return;
    }

    setToken(extractedToken);

    // 2. Validate token on backend and obtain activation challenge nonce
    async function startActivation() {
      try {
        const res = await fetch('/api/auth/activate/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: extractedToken }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Activation link is invalid or expired');
        }

        setNonceMessage(data.message);
        setUserInfo({
          id: data.id,
          name: data.name,
          expectedWallet: data.expectedWallet,
        });
      } catch (err) {
        setError(err.message || 'Activation link is invalid or expired');
      } finally {
        setLoading(false);
      }
    }

    startActivation();
  }, []);

  const isWalletMatched =
    account && userInfo?.expectedWallet &&
    account.toLowerCase() === userInfo.expectedWallet.toLowerCase();

  const handleConnectWallet = async () => {
    try {
      setError('');
      await connectWallet();
    } catch (err) {
      setError(err.message || 'Failed to connect MetaMask wallet.');
    }
  };

  const handleSignChallenge = async () => {
    if (!isWalletMatched) return;
    setError('');
    setIsSubmitting(true);
    try {
      const sig = await signMessage(nonceMessage);
      setSignature(sig);
    } catch (err) {
      setError(err.message || 'Failed to sign activation challenge.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteActivation = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!signature) {
      setError('Please sign the MetaMask challenge first.');
      return;
    }

    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('Password must be at least 8 characters long and contain at least one letter and one number.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/activate/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          signature,
          newPassword,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to activate account.');
      }

      setSuccess('Account activated successfully. Redirecting to login...');
      setTimeout(() => {
        navigate('/login');
      }, 2000);
    } catch (err) {
      setError(err.message || 'Account activation failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="login-container">
        <Loading />
      </div>
    );
  }

  return (
    <div className="login-container">
      <div className="login-card" style={{ maxWidth: '460px' }}>
        <h1 className="login-card__title">Account Activation</h1>
        <p className="login-card__subtitle">
          Verify your on-chain identity and set your personal account password
        </p>

        <ErrorMessage error={error} />
        <SuccessMessage message={success} />

        {userInfo && !success && (
          <div>
            <div style={{ background: 'var(--color-bg-secondary)', padding: '0.85rem', borderRadius: 'var(--radius-md)', marginBottom: '1.25rem', fontSize: '0.85rem' }}>
              <div><strong>User ID:</strong> {userInfo.id}</div>
              <div><strong>Name:</strong> {userInfo.name}</div>
              <div><strong>Registered Wallet:</strong> <span style={{ fontFamily: 'var(--font-mono)' }}>{shortenAddress(userInfo.expectedWallet)}</span></div>
            </div>

            {!account ? (
              <div style={{ marginBottom: '1.5rem' }}>
                <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)', marginBottom: '0.75rem' }}>
                  Please connect your registered MetaMask wallet to continue.
                </p>
                <button
                  type="button"
                  className="btn btn--primary"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={handleConnectWallet}
                >
                  Connect MetaMask Wallet
                </button>
              </div>
            ) : !isWalletMatched ? (
              <div className="alert alert--error" style={{ marginBottom: '1.5rem' }}>
                Connected MetaMask account ({shortenAddress(account)}) does not match your registered on-chain wallet ({shortenAddress(userInfo.expectedWallet)}). Please switch to the registered account in MetaMask to proceed.
              </div>
            ) : !signature ? (
              <div style={{ marginBottom: '1.5rem' }}>
                <div className="alert alert--info" style={{ marginBottom: '0.75rem' }}>
                  Wallet connected. Please sign the cryptographic challenge to verify ownership of your registered address.
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={handleSignChallenge}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? <span className="spinner"></span> : 'Sign Challenge in MetaMask'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleCompleteActivation}>
                <div className="alert alert--success" style={{ marginBottom: '1rem', fontSize: '0.8rem' }}>
                  Wallet signature verified for {shortenAddress(account)}. Now set your permanent password.
                </div>

                <div className="form-group">
                  <label htmlFor="newPassword">New Password (min 8 characters, letter & number)</label>
                  <input
                    id="newPassword"
                    type="password"
                    className="form-input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    disabled={isSubmitting}
                    placeholder="Enter password"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="confirmPassword">Confirm Password</label>
                  <input
                    id="confirmPassword"
                    type="password"
                    className="form-input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    disabled={isSubmitting}
                    placeholder="Re-enter password"
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn--primary"
                  style={{ width: '100%', justifyContent: 'center', marginTop: '1rem' }}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? <span className="spinner"></span> : 'Complete Activation & Set Password'}
                </button>
              </form>
            )}
          </div>
        )}

        <div style={{ marginTop: '1.5rem', textAlign: 'center', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: 'var(--color-accent)' }}>
            Back to Portal Login
          </Link>
        </div>
      </div>
    </div>
  );
}
