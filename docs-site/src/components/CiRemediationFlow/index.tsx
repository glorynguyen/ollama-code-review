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
        The moving packet follows the host-mediated remediation path, including explicit approval, post-apply verification, and read-only feedback analysis.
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
      </div>
      <div className={styles.failure}>
        <span className={styles.failureLabel}>Failure path</span>
        <code>post_apply_verification_failed</code>
        <span>Recommendations only: no automatic retry, rollback, push, deploy, or PR comment.</span>
      </div>
      <p className={flowStyles.caption}>
        Illustrative only — the CLI creates and polls jobs; the VS Code host performs approval-gated apply and post-apply verification. Feedback analysis only groups job history and recommends retry with approval or manual review.
      </p>
    </section>
  );
}
