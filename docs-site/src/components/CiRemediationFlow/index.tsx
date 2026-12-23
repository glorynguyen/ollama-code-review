import {Fragment, type ReactNode} from 'react';
import flowStyles from '../AgentCicdFlow/styles.module.css';
import styles from './styles.module.css';

const stages = [
  {icon: 'SARIF', label: 'SARIF input', detail: 'Actionable findings'},
  {icon: 'AI', label: 'Create jobs', detail: 'Bounded agent jobs'},
  {icon: '✓', label: 'Pre-apply verify', detail: 'Candidate copy'},
  {icon: '!', label: 'Approval', detail: 'Explicit host decision'},
  {icon: '</>', label: 'Apply', detail: 'Approved edit'},
  {icon: '↻', label: 'Post-apply verify', detail: 'Fresh candidate copy'},
  {icon: '∑', label: 'Feedback analysis', detail: 'Read-only retry guidance'},
  {icon: '2×', label: 'Retry with approval', detail: 'Linked attempt 2'},
] as const;

export default function CiRemediationFlow(): ReactNode {
  return (
    <section className={flowStyles.flow} aria-label="Agentic CI remediation flow">
      <div className={flowStyles.header}>
        <div>
          <span className={flowStyles.eyebrow}>Agentic CI remediation</span>
          <h2 className={flowStyles.title}>From SARIF to verified remediation</h2>
        </div>
        <span className={flowStyles.badge}>Visual guide</span>
      </div>
      <p className={flowStyles.intro}>
        The moving packet follows the host-mediated remediation path, including explicit approval, post-apply verification, read-only feedback analysis, and an explicit bounded retry.
      </p>
      <div className={flowStyles.stages}>
        {stages.map((stage, index) => (
          <Fragment key={stage.label}>
            <div className={flowStyles.stage}>
              <div
                className={flowStyles.node}
                style={{animationDelay: `${index * 650}ms`}}
              >
                <span className={flowStyles.icon} aria-hidden="true">{stage.icon}</span>
                <span className={flowStyles.nodeText}>
                  <span className={flowStyles.label}>{stage.label}</span>
                  <span className={flowStyles.detail}>{stage.detail}</span>
                </span>
              </div>
            </div>
            {index < stages.length - 1 && (
              <div className={flowStyles.connector} aria-hidden="true">
                <span
                  className={flowStyles.packet}
                  style={{animationDelay: `${index * 650}ms`}}
                />
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <div className={styles.status}>
        <div>
          <span className={styles.statusLabel}>Status / CLI</span>
          <span className={styles.statusDetail}>Separate pre-apply and post-apply evidence</span>
        </div>
        <code>postApplyVerificationPassed</code>
        <code>postApplyVerificationFailed</code>
        <code>feedback.retryRecommended</code>
        <code>feedback.recoveryRate</code>
        <code>retryOf</code>
        <code>attempt</code>
      </div>
      <div className={styles.failure}>
        <span className={styles.failureLabel}>Failure path</span>
        <code>post_apply_verification_failed</code>
        <span>Explicit retry only: no automatic retry, rollback, push, deploy, or PR comment.</span>
      </div>
      <p className={flowStyles.caption}>
        Illustrative only — the CLI creates, explicitly retries, and polls jobs; the VS Code host performs approval-gated apply and post-apply verification. Feedback analysis is read-only; every retry is a new linked job with the same approval boundary.
      </p>
    </section>
  );
}
