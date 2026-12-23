import {Fragment, type ReactNode} from 'react';
import styles from './styles.module.css';

const stages = [
  {icon: 'PR', label: 'Trigger', detail: 'Pull request opened'},
  {icon: '</>', label: 'Diff', detail: 'Context collected'},
  {icon: 'AI', label: 'Agent review', detail: 'Analyze with provider'},
  {icon: '#', label: 'Findings', detail: 'SARIF and comments'},
  {icon: '✓', label: 'Quality gate', detail: 'Pass or block'},
] as const;

export default function AgentCicdFlow(): ReactNode {
  return (
    <section className={styles.flow} aria-label="Agentic CI/CD review flow">
      <div className={styles.header}>
        <div>
          <span className={styles.eyebrow}>Agentic CI/CD flow</span>
          <h2 className={styles.title}>From pull request to quality gate</h2>
        </div>
        <span className={styles.badge}>Visual guide</span>
      </div>
      <p className={styles.intro}>
        The moving packet follows the headless review path, from source context to a pipeline decision.
      </p>
      <div className={styles.stages}>
        {stages.map((stage, index) => (
          <Fragment key={stage.label}>
            <div className={styles.stage}>
              <div
                className={styles.node}
                style={{animationDelay: `${index * 650}ms`}}
              >
                <span className={styles.icon} aria-hidden="true">{stage.icon}</span>
                <span className={styles.nodeText}>
                  <span className={styles.label}>{stage.label}</span>
                  <span className={styles.detail}>{stage.detail}</span>
                </span>
              </div>
            </div>
            {index < stages.length - 1 && (
              <div className={styles.connector} aria-hidden="true">
                <span
                  className={styles.packet}
                  style={{animationDelay: `${index * 650}ms`}}
                />
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <p className={styles.caption}>
        Illustrative only — the CLI runs when your pipeline invokes it; this animation does not call a provider.
      </p>
    </section>
  );
}
